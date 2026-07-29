<?php
/**
 * Drives the connector plugin's real api-client methods (WP -> SaaS) headlessly.
 * OP env: connect | verify | disconnect | sync. Mirrors the admin-post handlers'
 * status bookkeeping so webhooks fire after a successful connect. Output: JSON.
 */
$op  = getenv( 'OP' );
$s   = get_option( 'saas_connector_settings' );
$url = isset( $s['api_url'] ) ? $s['api_url'] : '';
$key = isset( $s['api_key'] ) ? $s['api_key'] : '';

switch ( $op ) {
	case 'connect':
		$r = Saas_Connector_Api_Client::connect( $url, $key );
		if ( ! empty( $r['ok'] ) ) {
			$s['status'] = 'connected';
			update_option( 'saas_connector_settings', $s, 'no' );
		}
		break;
	case 'verify':
		$r = Saas_Connector_Api_Client::verify( $url, $key );
		break;
	case 'disconnect':
		$r = Saas_Connector_Api_Client::disconnect( $url, $key );
		$s['status'] = 'disconnected';
		update_option( 'saas_connector_settings', $s, 'no' );
		break;
	case 'sync':
		$entity = getenv( 'ENTITY' ) ?: 'all';
		$r      = Saas_Connector_Api_Client::sync( $url, $key, $entity );
		break;
	default:
		$r = array( 'ok' => false, 'message' => 'unknown op' );
}
echo wp_json_encode( $r );
