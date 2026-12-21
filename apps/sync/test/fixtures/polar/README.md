# Polar webhook fixtures

Payloads written from Polar's public API reference (Webhooks → order.paid, order.refunded,
subscription.*, refund.created; API version 2026-10), with made-up ids, amounts in euro cents and a
fake customer. `__ACCOUNT__` in `customer.external_id` is replaced by the test with an account id,
as the checkout's `external_customer_id` would set it; the tests also strip it to test the email
fallback. Pro is product `3f1c2b7e-…` (matched through `POLAR_PRODUCTS`), Bands is `a7d0e5c2-…`
(matched through its product metadata `entitlement: "bands"`).
