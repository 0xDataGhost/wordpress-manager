<?php
/**
 * Plugin Name: E2E HTTP Allow (TEST HARNESS ONLY — NOT production-parity)
 * Description: Lets WordPress make outbound HTTP to the SINGLE disposable E2E SaaS
 *   host on this private Docker network.
 *
 * WHY THIS EXISTS
 *   WordPress core's wp_http_validate_url() blocks outbound requests to hosts that
 *   resolve to private/reserved IPs (a generic SSRF safety net). On this E2E
 *   network the SaaS is a Docker service name that resolves to a private IP, so
 *   the connector's own wp_remote_post() to the SaaS would be blocked.
 *
 * WHAT THIS DOES (and does NOT do)
 *   - Allows exactly ONE host — `wpm-woo-e2e-api` — as an external host. Nothing else.
 *   - Does NOT add a port filter: the SaaS runs on port 8080, already in WordPress's
 *     default safe-ports set (80/443/8080), so no port relaxation is needed.
 *   - Does NOT touch the connector plugin, its HMAC signing, authentication, or
 *     request validation. Those are exercised exactly as shipped.
 *
 * PRODUCTION PARITY
 *   NONE. In production the SaaS is a PUBLIC HTTPS host on :443 that passes
 *   wp_http_validate_url() natively, so this filter is never present in production.
 *   This file lives ONLY under tests/e2e and is mounted read-only into the test
 *   WordPress; it is NEVER packaged with or deployed alongside the connector plugin.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// The single test SaaS host, from the environment the E2E harness sets. Falls back
// to the fixed compose service name. Only this exact host is ever allowed.
$wpm_e2e_saas_host = getenv( 'WPM_E2E_SAAS_HOST' ) ?: 'wpm-woo-e2e-api';

add_filter(
	'http_request_host_is_external',
	static function ( $is_external, $host ) use ( $wpm_e2e_saas_host ) {
		return ( $host === $wpm_e2e_saas_host ) ? true : $is_external;
	},
	10,
	2
);
