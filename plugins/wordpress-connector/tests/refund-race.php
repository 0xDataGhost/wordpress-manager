<?php
/**
 * Lightweight, dependency-free regression test for the refund idempotency /
 * concurrent-double-refund guard (P0.1). Run with:
 *
 *     php plugins/wordpress-connector/tests/refund-race.php
 *
 * It stubs the WordPress / WooCommerce boundary and an in-memory `$wpdb` whose
 * INSERT emulates the real table's PRIMARY KEY(key_hash) uniqueness, then drives
 * the REAL Saas_Connector_Orders::create_refund() and the REAL claim helpers.
 *
 * Concurrency model: two racing requests both run their "does a refund for this
 * key already exist?" check before either commits, so neither sees the other's
 * in-flight refund. That is reproduced here by a WC_Order whose get_refunds()
 * returns a fixed pre-batch snapshot (empty) — exactly what each concurrent
 * request observes in production.
 *
 * Exit code: non-zero if any test FAILS (SKIP does not fail the run), so the same
 * file demonstrates RED against the unpatched code and GREEN after the fix.
 */

error_reporting( E_ALL & ~E_DEPRECATED );

// ── WordPress / WooCommerce constants ────────────────────────────────────────
define( 'ABSPATH', __DIR__ . '/' );
define( 'DAY_IN_SECONDS', 86400 );
if ( ! defined( 'ARRAY_A' ) ) {
	define( 'ARRAY_A', 'ARRAY_A' );
}

// ── Minimal WP primitives ────────────────────────────────────────────────────
class WP_Error {
	private $code;
	private $message;
	private $data;
	public function __construct( $code = '', $message = '', $data = array() ) {
		$this->code    = $code;
		$this->message = $message;
		$this->data    = $data;
	}
	public function get_error_code() {
		return $this->code;
	}
	public function get_error_message() {
		return $this->message;
	}
	public function get_error_data() {
		return $this->data;
	}
}
function is_wp_error( $thing ) {
	return $thing instanceof WP_Error;
}

class WP_REST_Response {
	private $data;
	private $status;
	public function __construct( $data = null, $status = 200 ) {
		$this->data   = $data;
		$this->status = $status;
	}
	public function get_data() {
		return $this->data;
	}
	public function get_status() {
		return $this->status;
	}
}

class WP_REST_Request implements ArrayAccess {
	private $attrs;
	private $body;
	private $headers;
	public function __construct( $attrs = array(), $body = array(), $headers = array() ) {
		$this->attrs   = $attrs;
		$this->body    = $body;
		$this->headers = $headers;
	}
	public function get_json_params() {
		return $this->body;
	}
	public function get_header( $name ) {
		return isset( $this->headers[ $name ] ) ? $this->headers[ $name ] : '';
	}
	#[\ReturnTypeWillChange]
	public function offsetExists( $o ) {
		return isset( $this->attrs[ $o ] );
	}
	#[\ReturnTypeWillChange]
	public function offsetGet( $o ) {
		return isset( $this->attrs[ $o ] ) ? $this->attrs[ $o ] : null;
	}
	#[\ReturnTypeWillChange]
	public function offsetSet( $o, $v ) {
		$this->attrs[ $o ] = $v;
	}
	#[\ReturnTypeWillChange]
	public function offsetUnset( $o ) {
		unset( $this->attrs[ $o ] );
	}
}

// ── WooCommerce stubs ────────────────────────────────────────────────────────
class WC_Order {
	public $id;
	public $refunds;
	public $total;
	public $refunded;
	public $currency;
	public $status;
	public $payment_method;
	public function __construct( $id, $opts = array() ) {
		$this->id             = $id;
		$this->refunds        = isset( $opts['refunds'] ) ? $opts['refunds'] : array();
		$this->total          = isset( $opts['total'] ) ? $opts['total'] : 100.0;
		$this->refunded       = isset( $opts['refunded'] ) ? $opts['refunded'] : 0.0;
		$this->currency       = isset( $opts['currency'] ) ? $opts['currency'] : 'USD';
		$this->status         = isset( $opts['status'] ) ? $opts['status'] : 'processing';
		$this->payment_method = isset( $opts['payment_method'] ) ? $opts['payment_method'] : 'stub_gateway';
	}
	public function get_id() {
		return $this->id;
	}
	public function get_refunds() {
		return $this->refunds;
	}
	public function get_total() {
		return $this->total;
	}
	public function get_total_refunded() {
		return $this->refunded;
	}
	public function get_currency() {
		return $this->currency;
	}
	public function get_status() {
		return $this->status;
	}
	public function get_payment_method() {
		return $this->payment_method;
	}
	public function get_date_modified() {
		return null;
	}
}

class WC_Order_Refund {
	private $id;
	private $amount;
	private $reason;
	private $meta = array();
	public function __construct( $id, $amount, $reason ) {
		$this->id     = $id;
		$this->amount = $amount;
		$this->reason = $reason;
	}
	public function get_id() {
		return $this->id;
	}
	public function get_amount() {
		return $this->amount;
	}
	public function get_reason() {
		return $this->reason;
	}
	public function update_meta_data( $k, $v ) {
		$this->meta[ $k ] = $v;
	}
	public function get_meta( $k ) {
		return isset( $this->meta[ $k ] ) ? $this->meta[ $k ] : '';
	}
	public function save() {}
	public function get_date_created() {
		return null;
	}
	public function get_refunded_payment() {
		return false;
	}
}

class WC_Payment_Gateway {}
class Stub_Refund_Gateway extends WC_Payment_Gateway {
	public function supports( $f ) {
		return true;
	}
	public function process_refund( $order_id, $amount, $reason ) {
		$GLOBALS['__gateway_calls']++;
		return true;
	}
}
function WC() {
	return new class() {
		public function payment_gateways() {
			return new class() {
				public function payment_gateways() {
					return array( 'stub_gateway' => new Stub_Refund_Gateway() );
				}
			};
		}
	};
}

function wc_get_order( $id ) {
	return isset( $GLOBALS['__order'] ) ? $GLOBALS['__order'] : false;
}
function wc_create_refund( $args ) {
	$GLOBALS['__wc_create_refund_calls']++;
	return new WC_Order_Refund(
		$GLOBALS['__refund_id_seq']++,
		(float) $args['amount'],
		isset( $args['reason'] ) ? (string) $args['reason'] : ''
	);
}
function wc_format_decimal( $v ) {
	return (string) $v;
}
function absint( $v ) {
	return abs( (int) $v );
}
function sanitize_text_field( $v ) {
	return trim( (string) $v );
}
function sanitize_textarea_field( $v ) {
	return trim( (string) $v );
}
function __( $s, $d = null ) {
	return $s;
}
function wp_delete_post( $id, $force = false ) {
	return true;
}
function wp_json_encode( $data ) {
	return json_encode( $data );
}
function wp_generate_uuid4() {
	return 'owner-' . ( $GLOBALS['__uuid_seq']++ );
}

// ── In-memory $wpdb emulating PRIMARY KEY(key_hash) atomicity ─────────────────
class Fake_WPDB {
	public $prefix = 'wp_';
	public $rows   = array();
	public function get_charset_collate() {
		return '';
	}
	public function prepare( $sql, ...$args ) {
		return array( 'sql' => $sql, 'args' => $args );
	}
	public function query( $p ) {
		$sql = $p['sql'];
		$a   = $p['args'];
		if ( false !== stripos( $sql, 'INSERT' ) ) {
			$kh = $a[0];
			if ( isset( $this->rows[ $kh ] ) ) {
				return 0; // duplicate — INSERT IGNORE no-op.
			}
			$this->rows[ $kh ] = array(
				'key_hash'    => $kh,
				'command_id'  => $a[1],
				'status_code' => (int) $a[2],
				'response'    => null,
			);
			return 1;
		}
		if ( false !== stripos( $sql, 'UPDATE' ) ) {
			$st = $a[0];
			$rp = $a[1];
			$kh = $a[2];
			$cmd = $a[3];
			if ( isset( $this->rows[ $kh ] ) && $this->rows[ $kh ]['command_id'] === $cmd ) {
				$this->rows[ $kh ]['status_code'] = (int) $st;
				$this->rows[ $kh ]['response']    = $rp;
				return 1;
			}
			return 0;
		}
		if ( false !== stripos( $sql, 'DELETE' ) ) {
			$kh  = $a[0];
			$cmd = $a[1];
			$st  = isset( $a[2] ) ? (int) $a[2] : null;
			if (
				isset( $this->rows[ $kh ] )
				&& $this->rows[ $kh ]['command_id'] === $cmd
				&& ( null === $st || $this->rows[ $kh ]['status_code'] === $st )
			) {
				unset( $this->rows[ $kh ] );
				return 1;
			}
			return 0;
		}
		return false;
	}
	public function get_row( $p, $output = ARRAY_A ) {
		$kh = $p['args'][0];
		if ( ! isset( $this->rows[ $kh ] ) ) {
			return null;
		}
		return array(
			'status_code' => $this->rows[ $kh ]['status_code'],
			'response'    => $this->rows[ $kh ]['response'],
		);
	}
}

// ── Plugin collaborators the refund path touches ─────────────────────────────
class Saas_Connector_Signature {
	public static function authorize_rest( $request, $require_woocommerce = true ) {
		return true;
	}
}
class Saas_Connector_Versioning {
	public static function version_of( $date ) {
		return 'v1';
	}
	public static function check( $request, $date ) {
		return true;
	}
}
class Saas_Connector_Echo {
	public static function current_command_id() {
		return isset( $GLOBALS['__cmd_id'] ) ? $GLOBALS['__cmd_id'] : '';
	}
}

// ── Real code under test ─────────────────────────────────────────────────────
require __DIR__ . '/../includes/class-saas-connector-idempotency.php';
require __DIR__ . '/../includes/class-saas-connector-orders.php';

// ── Test harness ─────────────────────────────────────────────────────────────
$GLOBALS['wpdb']  = new Fake_WPDB();
$GLOBALS['__uuid_seq'] = 1;
$fails = 0;
$skips = 0;

function reset_world( array $order_opts = array() ) {
	$GLOBALS['wpdb']->rows                    = array();
	$GLOBALS['__wc_create_refund_calls']      = 0;
	$GLOBALS['__gateway_calls']               = 0;
	$GLOBALS['__refund_id_seq']               = 5000;
	$GLOBALS['__order']                       = new WC_Order( 10, $order_opts );
	$GLOBALS['__cmd_id']                      = '';
}

function ok( $name, $cond ) {
	global $fails;
	if ( $cond ) {
		echo "PASS  $name\n";
	} else {
		echo "FAIL  $name\n";
		$fails++;
	}
}
function skip( $name, $why ) {
	global $skips;
	$skips++;
	echo "SKIP  $name ($why)\n";
}

function refund_request( $key, $amount = '5.00', $refund_payment = true ) {
	$headers = array();
	if ( '' !== $key ) {
		$headers[ Saas_Connector_Idempotency::HEADER_KEY ] = $key;
	}
	return new WP_REST_Request(
		array( 'id' => 10 ),
		array(
			'amount'        => $amount,
			'reason'        => 'test',
			'refundPayment' => $refund_payment,
			'currency'      => 'USD',
		),
		$headers
	);
}

$orders               = new Saas_Connector_Orders();
$has_claim            = method_exists( 'Saas_Connector_Idempotency', 'claim_refund' );

echo "── P0.1 refund idempotency / race regression ──\n";

// Test 1 — a refund with no idempotency key is rejected with 400.
reset_world();
$res = $orders->create_refund( refund_request( '', '5.00', false ) );
ok(
	'1. missing idempotency key -> 400',
	is_wp_error( $res )
		&& 'missing_idempotency_key' === $res->get_error_code()
		&& 400 === ( $res->get_error_data()['status'] ?? 0 )
);

// Test 2 — two same-key requests (racing: neither sees the other's refund)
// create at most ONE WooCommerce refund and start at most ONE gateway movement.
reset_world( array( 'refunds' => array() ) );
$GLOBALS['__cmd_id'] = 'cmd-A';
$orders->create_refund( refund_request( 'K2', '5.00', true ) );
$GLOBALS['__cmd_id'] = 'cmd-B';
$orders->create_refund( refund_request( 'K2', '5.00', true ) );
ok(
	'2. concurrent same-key -> one refund record',
	1 === $GLOBALS['__wc_create_refund_calls']
);
ok(
	'2. concurrent same-key -> one gateway call',
	1 === $GLOBALS['__gateway_calls']
);

// Test 3 — a duplicate while the first is still in-progress gets 503 and starts
// no side effects.
if ( ! $has_claim ) {
	skip( '3. in-progress duplicate -> 503', 'claim helpers not present yet' );
} else {
	reset_world();
	// First owner takes the claim (status 102, still running).
	$first = Saas_Connector_Idempotency::claim_refund( 'K3', 'owner-A' );
	// A second full request for the same key must be told to back off.
	$GLOBALS['__cmd_id'] = 'cmd-Y';
	$res = $orders->create_refund( refund_request( 'K3', '5.00', true ) );
	ok(
		'3. in-progress duplicate -> 503',
		'owned' === $first['state']
			&& is_wp_error( $res )
			&& 503 === ( $res->get_error_data()['status'] ?? 0 )
	);
	ok(
		'3. in-progress duplicate -> no side effects',
		0 === $GLOBALS['__wc_create_refund_calls'] && 0 === $GLOBALS['__gateway_calls']
	);
}

// Test 4 — replay after a successful refund returns the SAME response with no
// new side effects.
if ( ! $has_claim ) {
	skip( '4. replay after success', 'claim helpers not present yet' );
} else {
	reset_world( array( 'refunds' => array() ) );
	$GLOBALS['__cmd_id'] = 'cmd-A';
	$first = $orders->create_refund( refund_request( 'K4', '5.00', true ) );
	$calls_after_first   = $GLOBALS['__wc_create_refund_calls'];
	$gw_after_first      = $GLOBALS['__gateway_calls'];
	$GLOBALS['__cmd_id'] = 'cmd-B';
	$replay = $orders->create_refund( refund_request( 'K4', '5.00', true ) );
	ok(
		'4. replay -> same 201 response, no new side effects',
		$first instanceof WP_REST_Response
			&& $replay instanceof WP_REST_Response
			&& 201 === $replay->get_status()
			&& ! empty( $replay->get_data()['replayed'] )
			&& $calls_after_first === $GLOBALS['__wc_create_refund_calls']
			&& $gw_after_first === $GLOBALS['__gateway_calls']
	);
}

// Test 5 — only the owner that created the claim can complete or release it.
if ( ! $has_claim ) {
	skip( '5. owner-scoped complete/release', 'claim helpers not present yet' );
} else {
	reset_world();
	Saas_Connector_Idempotency::claim_refund( 'K5', 'owner-A' );
	$wrong_complete = Saas_Connector_Idempotency::complete_refund( 'K5', 'WRONG', 201, array( 'x' => 1 ) );
	$still_locked   = Saas_Connector_Idempotency::claim_refund( 'K5', 'owner-Z' );
	$right_complete = Saas_Connector_Idempotency::complete_refund( 'K5', 'owner-A', 201, array( 'x' => 1 ) );
	$now_completed  = Saas_Connector_Idempotency::claim_refund( 'K5', 'owner-Z' );

	Saas_Connector_Idempotency::claim_refund( 'K5b', 'owner-A' );
	$wrong_release  = Saas_Connector_Idempotency::release_refund( 'K5b', 'WRONG' );
	$still_there    = Saas_Connector_Idempotency::claim_refund( 'K5b', 'owner-Z' );
	$right_release  = Saas_Connector_Idempotency::release_refund( 'K5b', 'owner-A' );
	$reclaimable    = Saas_Connector_Idempotency::claim_refund( 'K5b', 'owner-Z' );

	ok(
		'5. wrong owner cannot complete',
		false === $wrong_complete && 'in_progress' === $still_locked['state']
	);
	ok(
		'5. right owner completes -> replayable',
		true === $right_complete && 'completed' === $now_completed['state']
	);
	ok(
		'5. wrong owner cannot release, right owner can',
		false === $wrong_release
			&& 'in_progress' === $still_there['state']
			&& true === $right_release
			&& 'owned' === $reclaimable['state']
	);
}

// Test 6 — a refund with NO X-Saas-Command-Id still gets a non-empty (generated)
// owner token and succeeds; the empty command id never reaches the claim.
reset_world( array( 'refunds' => array() ) );
$GLOBALS['__cmd_id'] = ''; // simulate a missing X-Saas-Command-Id header
$res6 = $orders->create_refund( refund_request( 'K6', '5.00', true ) );
ok(
	'6. missing command id -> refund succeeds with a generated owner',
	$res6 instanceof WP_REST_Response
		&& 201 === $res6->get_status()
		&& 1 === $GLOBALS['__wc_create_refund_calls']
		&& 1 === $GLOBALS['__gateway_calls']
);

// Test 7 — an empty owner token can never complete or release another owner's
// claim (owner-scoping must hold even against an empty token).
if ( ! $has_claim ) {
	skip( '7. empty owner cannot hijack a claim', 'claim helpers not present yet' );
} else {
	reset_world();
	Saas_Connector_Idempotency::claim_refund( 'K7', 'owner-real' );
	$empty_complete = Saas_Connector_Idempotency::complete_refund( 'K7', '', 201, array( 'x' => 1 ) );
	$empty_release  = Saas_Connector_Idempotency::release_refund( 'K7', '' );
	$still_locked   = Saas_Connector_Idempotency::claim_refund( 'K7', 'owner-other' );
	ok(
		'7. empty owner cannot complete or release another owner\'s claim',
		false === $empty_complete
			&& false === $empty_release
			&& 'in_progress' === $still_locked['state']
	);
}

echo "\n";
echo "fails=$fails skips=$skips\n";
exit( $fails > 0 ? 1 : 0 );
