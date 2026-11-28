# Inventory ledger
Migration creates an opening balance for existing SKUs without modifying available stock. Historical movements before activation are not reconstructed. Damaged units start at zero (no earlier condition records exist). Available stock is sellable and excludes order reservations and damaged stock.
- Inventory: search, filter and export all matching SKUs (max 10,000); CSV formula prefixes are escaped.
- Manage stock: receive, remove, damage, recover, dispose; reason required, stale balances rejected.
- Product editor absolute count changes require a reason and expected count.
- Reservations and cancellations record changes atomically; delivery does not decrement again.
- Returns: receipt alone never restocks; inspect received units by order item. Cumulative inspected units cannot exceed ordered quantity. Damaged units remain unavailable. No refund is issued.
- Opening balances and history are not a financial inventory valuation or evidence of physical counts. Actor names are snapshots; automatic checkout events are recorded as system/customer actions with order references.
