<?php
/**
 * WooCommerce-side read/write operations for the E2E harness, parameterised via
 * env vars (OP + operands). Writes trigger the connector's WP->SaaS webhooks.
 * Output is a single deterministic line the harness parses.
 */
$op = getenv( 'OP' );

switch ( $op ) {
	case 'seed_products':
		$count = max( 0, (int) getenv( 'COUNT' ) );
		for ( $i = 1; $i <= $count; $i++ ) {
			$product_id = wp_insert_post(
				array(
					'post_type'   => 'product',
					'post_status' => 'publish',
					'post_title'  => 'E2E Sync Limit ' . $i,
				)
			);
			if ( is_wp_error( $product_id ) ) {
				echo 'error';
				break 2;
			}
			wp_set_object_terms( $product_id, 'simple', 'product_type' );
			update_post_meta( $product_id, '_regular_price', '1.00' );
			update_post_meta( $product_id, '_price', '1.00' );
		}
		echo 'seeded=' . $count;
		break;

	case 'product_update':
		$p = wc_get_product( (int) getenv( 'WPID' ) );
		if ( getenv( 'NAME' ) ) {
			$p->set_name( getenv( 'NAME' ) );
		}
		if ( getenv( 'PRICE' ) ) {
			$p->set_regular_price( getenv( 'PRICE' ) );
		}
		if ( getenv( 'STOCK' ) !== false && getenv( 'STOCK' ) !== '' ) {
			$p->set_manage_stock( true );
			$p->set_stock_quantity( (int) getenv( 'STOCK' ) );
		}
		$p->save();
		echo 'ok id=' . $p->get_id();
		break;

	case 'order_create':
		$o = wc_create_order();
		$o->add_product( wc_get_product( (int) getenv( 'WPID' ) ), (int) ( getenv( 'QTY' ) ?: 1 ) );
		$o->set_address(
			array(
				'first_name' => 'Test',
				'last_name'  => 'Buyer',
				'email'      => 'buyer@e2e.test',
				'phone'      => '0500000000',
			),
			'billing'
		);
		$o->set_status( 'processing' );
		$o->calculate_totals();
		echo (int) $o->save();
		break;

	case 'order_resave':
		$o = wc_get_order( (int) getenv( 'OID' ) );
		$o->calculate_totals();
		$o->save();
		echo 'ok total=' . $o->get_total();
		break;

	case 'coupon_edit':
		$id = wc_get_coupon_id_by_code( getenv( 'CODE' ) );
		update_post_meta( $id, 'coupon_amount', getenv( 'AMOUNT' ) );
		// A genuine post update (as the WC admin performs) fires save_post_shop_coupon.
		wp_update_post( array( 'ID' => $id, 'post_excerpt' => 'e2e edit ' . time() ) );
		echo 'ok amount=' . ( new WC_Coupon( $id ) )->get_amount();
		break;

	case 'read_product':
		$p = wc_get_product( (int) getenv( 'WPID' ) );
		echo $p ? ( 'name=' . $p->get_name() . '|price=' . $p->get_price() . '|stock=' . $p->get_stock_quantity() . '|status=' . $p->get_status() ) : 'NOTFOUND';
		break;

	case 'read_order':
		$o = wc_get_order( (int) getenv( 'OID' ) );
		echo $o ? ( 'status=' . $o->get_status() . '|total=' . $o->get_total() . '|refunded=' . $o->get_total_refunded() ) : 'NOTFOUND';
		break;

	case 'notes_contains':
		$notes  = wc_get_order_notes( array( 'order_id' => (int) getenv( 'OID' ), 'limit' => 200 ) );
		$needle = getenv( 'NEEDLE' );
		$n      = 0;
		foreach ( $notes as $note ) {
			if ( '' !== $needle && false !== strpos( $note->content, $needle ) ) {
				$n++;
			}
		}
		echo (int) $n;
		break;

	case 'read_coupon':
		$id = wc_get_coupon_id_by_code( getenv( 'CODE' ) );
		echo $id ? ( 'amount=' . ( new WC_Coupon( $id ) )->get_amount() ) : 'NOTFOUND';
		break;

	default:
		echo 'unknown op';
}
