<?php
/**
 * Idempotency store for SaaS commands (Phase 25).
 *
 * Every mutating SaaS request carries an X-Saas-Idempotency-Key header. The
 * first successful execution stores its response in a dedicated table; a
 * replayed key returns the stored response WITHOUT re-applying the mutation,
 * so a SaaS retry (timeout, crash, Command Center retry) can never double-apply
 * a change. Failed executions are NOT stored — a retry re-executes them.
 *
 * Durable table (not transients) because idempotency is a correctness
 * guarantee: external object caches may evict transients at any time.
 *
 * @package SaasConnector
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Saas_Connector_Idempotency {

	const HEADER_KEY = 'X-Saas-Idempotency-Key';

	/** Stored responses expire after this many days (belt-and-braces GC). */
	const TTL_DAYS = 7;

	/**
	 * status_code marker for a refund claim that is owned but still executing
	 * (HTTP 102 Processing). A completed claim overwrites it with the real 2xx.
	 */
	const REFUND_CLAIM_IN_PROGRESS = 102;

	/** Namespaces refund claim rows so they can never collide with wrap() rows. */
	const REFUND_CLAIM_PREFIX = 'refund_claim:';

	/** Bump when the table shape changes; checked on plugins_loaded. */
	const SCHEMA_VERSION = '1';

	const SCHEMA_OPTION = 'saas_connector_idempotency_schema';

	/**
	 * Fully-prefixed table name.
	 *
	 * @return string
	 */
	private static function table() {
		global $wpdb;
		return $wpdb->prefix . 'saas_connector_idempotency';
	}

	/**
	 * Create/upgrade the table. Called on activation and (cheaply, via version
	 * option check) on plugins_loaded so upgrades that skip activation still
	 * get the table.
	 */
	public static function install() {
		if ( self::SCHEMA_VERSION === get_option( self::SCHEMA_OPTION ) ) {
			return;
		}
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$table   = self::table();
		$charset = $wpdb->get_charset_collate();
		// key_hash is sha256 hex of the raw idempotency key (bounded, indexable).
		$sql = "CREATE TABLE {$table} (
			key_hash char(64) NOT NULL,
			command_id varchar(64) NOT NULL DEFAULT '',
			status_code smallint unsigned NOT NULL DEFAULT 200,
			response longtext NULL,
			created_at datetime NOT NULL,
			PRIMARY KEY  (key_hash),
			KEY created_at (created_at)
		) {$charset};";
		dbDelta( $sql );

		update_option( self::SCHEMA_OPTION, self::SCHEMA_VERSION, false );
	}

	/**
	 * Execute a REST callback under the request's idempotency key.
	 *
	 * No key header -> plain execution (reads and legacy callers unaffected).
	 * Known key      -> stored response replayed, mutation NOT re-applied.
	 * New key        -> callback runs; a successful WP_REST_Response is stored.
	 *
	 * @param WP_REST_Request $request  Incoming authenticated request.
	 * @param callable        $callback function( WP_REST_Request ): WP_REST_Response|WP_Error.
	 * @return WP_REST_Response|WP_Error
	 */
	public static function wrap( WP_REST_Request $request, $callback ) {
		$raw_key = (string) $request->get_header( self::HEADER_KEY );
		if ( '' === $raw_key || strlen( $raw_key ) > 255 ) {
			return call_user_func( $callback, $request );
		}
		$key_hash = hash( 'sha256', $raw_key );

		$stored = self::find( $key_hash );
		if ( null !== $stored ) {
			$body = json_decode( (string) $stored['response'], true );
			if ( is_array( $body ) ) {
				$body['replayed'] = true;
				return new WP_REST_Response( $body, (int) $stored['status_code'] );
			}
			// Unreadable stored row: fall through and re-execute (safe: the row
			// only exists for previously SUCCESSFUL executions of idempotent
			// callbacks; re-running is the lesser evil vs. failing forever).
		}

		$response = call_user_func( $callback, $request );

		if ( $response instanceof WP_REST_Response ) {
			$status = (int) $response->get_status();
			if ( $status >= 200 && $status < 300 ) {
				self::store( $key_hash, $status, $response->get_data() );
			}
		}

		return $response;
	}

	/**
	 * Look up a stored response by key hash (expired rows are ignored).
	 *
	 * @param string $key_hash sha256 hex of the idempotency key.
	 * @return array{status_code:int|string,response:string}|null
	 */
	private static function find( $key_hash ) {
		global $wpdb;
		$table  = self::table();
		$cutoff = gmdate( 'Y-m-d H:i:s', time() - self::TTL_DAYS * DAY_IN_SECONDS );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- table name is plugin-controlled.
		$row = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT status_code, response FROM {$table} WHERE key_hash = %s AND created_at > %s",
				$key_hash,
				$cutoff
			),
			ARRAY_A
		);
		return is_array( $row ) ? $row : null;
	}

	/**
	 * Persist a successful response and opportunistically purge expired rows.
	 *
	 * @param string $key_hash sha256 hex of the idempotency key.
	 * @param int    $status   HTTP status of the stored response.
	 * @param mixed  $data     Response body (JSON-encodable envelope).
	 */
	private static function store( $key_hash, $status, $data ) {
		global $wpdb;
		$table = self::table();

		$command_id = '';
		if ( class_exists( 'Saas_Connector_Echo' ) ) {
			$command_id = Saas_Connector_Echo::current_command_id();
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery
		$wpdb->replace(
			$table,
			array(
				'key_hash'    => $key_hash,
				'command_id'  => substr( $command_id, 0, 64 ),
				'status_code' => $status,
				'response'    => wp_json_encode( $data ),
				'created_at'  => gmdate( 'Y-m-d H:i:s' ),
			),
			array( '%s', '%s', '%d', '%s', '%s' )
		);

		// Cheap probabilistic GC (~1% of writes) keeps the table bounded.
		if ( 0 === wp_rand( 0, 99 ) ) {
			$cutoff = gmdate( 'Y-m-d H:i:s', time() - self::TTL_DAYS * DAY_IN_SECONDS );
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- table name is plugin-controlled.
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE created_at <= %s", $cutoff ) );
		}
	}

	/** sha256 of a namespaced refund idempotency key (bounded, indexable). */
	private static function refund_key_hash( $raw_key ) {
		return hash( 'sha256', self::REFUND_CLAIM_PREFIX . $raw_key );
	}

	/**
	 * Atomically claim ownership of a refund for an idempotency key (P0.1).
	 *
	 * Reuses this table's PRIMARY KEY(key_hash) as the concurrency primitive: an
	 * INSERT IGNORE succeeds for exactly ONE request; every concurrent duplicate
	 * sees affected-rows 0 and inspects the existing row. The winner proceeds to
	 * create the WooCommerce refund and (optionally) move money; a duplicate
	 * either replays a stored completed response or is told to back off. This is
	 * an ownership claim, not a session lock, so it is independent of the DB
	 * connection lifecycle and survives a process crash as a durable row.
	 *
	 * @param string $raw_key Refund idempotency key.
	 * @param string $owner   Unique owner token for this request (the command id).
	 * @return array{state:string,status?:int,response?:array} state is one of
	 *         'owned' (caller may proceed), 'completed' (replay 'response'/'status')
	 *         or 'in_progress' (another owner holds the claim — caller returns 503).
	 */
	public static function claim_refund( $raw_key, $owner ) {
		global $wpdb;
		$table    = self::table();
		$key_hash = self::refund_key_hash( $raw_key );

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- table name is plugin-controlled.
		$affected = $wpdb->query(
			$wpdb->prepare(
				"INSERT IGNORE INTO {$table} (key_hash, command_id, status_code, response, created_at) VALUES (%s, %s, %d, NULL, %s)",
				$key_hash,
				substr( (string) $owner, 0, 64 ),
				self::REFUND_CLAIM_IN_PROGRESS,
				gmdate( 'Y-m-d H:i:s' )
			)
		);

		if ( 1 === $affected ) {
			return array( 'state' => 'owned' );
		}

		// Lost the claim — inspect the existing row.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- table name is plugin-controlled.
		$row = $wpdb->get_row(
			$wpdb->prepare( "SELECT status_code, response FROM {$table} WHERE key_hash = %s", $key_hash ),
			ARRAY_A
		);
		if ( is_array( $row ) ) {
			$status = (int) $row['status_code'];
			if ( $status >= 200 && $status < 300 ) {
				$body = json_decode( (string) $row['response'], true );
				if ( is_array( $body ) ) {
					$body['replayed'] = true;
					return array(
						'state'    => 'completed',
						'status'   => $status,
						'response' => $body,
					);
				}
			}
		}

		// In progress (102) or an unreadable row — do NOT take over in P0.
		return array( 'state' => 'in_progress' );
	}

	/**
	 * Persist a refund's final result into its claim row (owner-scoped). The row
	 * is kept (not deleted) so a later replay returns the same response at once.
	 *
	 * @param string $raw_key Refund idempotency key.
	 * @param string $owner   Owner token that created the claim.
	 * @param int    $status  Final HTTP status (2xx).
	 * @param mixed  $data    Response body (JSON-encodable, non-sensitive).
	 * @return bool True when the owning row was updated.
	 */
	public static function complete_refund( $raw_key, $owner, $status, $data ) {
		global $wpdb;
		$table = self::table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return (bool) $wpdb->query(
			$wpdb->prepare(
				"UPDATE {$table} SET status_code = %d, response = %s WHERE key_hash = %s AND command_id = %s",
				(int) $status,
				wp_json_encode( $data ),
				self::refund_key_hash( $raw_key ),
				substr( (string) $owner, 0, 64 )
			)
		);
	}

	/**
	 * Release an in-progress refund claim (owner-scoped). Only deletes a row that
	 * is still IN_PROGRESS and owned by this token — a completed row is never
	 * dropped. Used only when a request fails BEFORE any refund record is created
	 * and BEFORE any gateway movement is attempted.
	 *
	 * @param string $raw_key Refund idempotency key.
	 * @param string $owner   Owner token that created the claim.
	 * @return bool True when the owning in-progress row was deleted.
	 */
	public static function release_refund( $raw_key, $owner ) {
		global $wpdb;
		$table = self::table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return (bool) $wpdb->query(
			$wpdb->prepare(
				"DELETE FROM {$table} WHERE key_hash = %s AND command_id = %s AND status_code = %d",
				self::refund_key_hash( $raw_key ),
				substr( (string) $owner, 0, 64 ),
				self::REFUND_CLAIM_IN_PROGRESS
			)
		);
	}
}
