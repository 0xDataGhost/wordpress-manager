<?php
/**
 * SaaS -> WP inbound HMAC negative tests. Crafts requests to the CONNECTOR's own
 * REST surface (Saas_Connector_Signature::authorize_rest) with signature
 * variations to prove the plugin REJECTS anything but a valid, fresh signature.
 *
 * CASE env: valid | missing | tampered | stale | modbody.
 * Prints exactly: code=<http-status>   (0 on transport error).
 *
 * The shared HMAC secret is the stored connector api_key; it is used only to
 * sign here and is NEVER printed.
 */
$s   = get_option( 'saas_connector_settings' );
$key = isset( $s['api_key'] ) ? $s['api_key'] : '';
$oid = getenv( 'OID' );
$case = getenv( 'CASE' );

$body = wp_json_encode( array( 'note' => 'hmac-e2e-' . $case, 'customerNote' => false ) );
$ts   = (string) time();
$sig  = base64_encode( hash_hmac( 'sha256', $ts . '.' . $body, $key, true ) );

$headers = array(
	'Authorization'    => 'Bearer ' . $key,
	'Content-Type'     => 'application/json',
	'X-Saas-Timestamp' => $ts,
	'X-Saas-Signature' => $sig,
);
$send_body = $body;

switch ( $case ) {
	case 'valid':
		break;
	case 'missing':
		unset( $headers['X-Saas-Signature'], $headers['X-Saas-Timestamp'] );
		break;
	case 'tampered':
		$headers['X-Saas-Signature'] = base64_encode( 'this-is-not-the-right-signature!' );
		break;
	case 'stale':
		// A CORRECTLY signed request, but with a timestamp outside the 300s window,
		// so only the freshness check can reject it.
		$old                          = (string) ( time() - 600 );
		$headers['X-Saas-Timestamp']  = $old;
		$headers['X-Saas-Signature']  = base64_encode( hash_hmac( 'sha256', $old . '.' . $body, $key, true ) );
		break;
	case 'modbody':
		// Signature is over $body, but a DIFFERENT body is sent — the connector
		// recomputes over the raw bytes it receives and must reject the mismatch.
		$send_body = wp_json_encode( array( 'note' => 'DIFFERENT body after signing', 'customerNote' => false ) );
		break;
}

$r    = wp_remote_post(
	home_url( '/wp-json/saas/v1/orders/' . rawurlencode( $oid ) . '/notes' ),
	array( 'headers' => $headers, 'body' => $send_body, 'timeout' => 20 )
);
$code = is_wp_error( $r ) ? 0 : (int) wp_remote_retrieve_response_code( $r );
echo 'code=' . $code;
