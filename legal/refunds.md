> **Draft, to be reviewed by a lawyer before use.** Not in force. Placeholders in `{{…}}` are filled in before publishing.

# {{PRODUCT_NAME}} Refunds and Cancellation

Last updated: {{EFFECTIVE_DATE}}

{{PRODUCT_NAME}} is made by Ville Jokinen, a sole trader in Finland (business ID {{BUSINESS_ID}}). Purchases are sold by **Polar Software, Inc.** ("Polar"), our merchant of record: Polar takes the payment and issues the refund. Polar's [Buyer Terms](https://polar.sh/legal/checkout-buyer-terms) also apply to your purchase. This page explains your legal rights and the refunds we offer on top of them.

## 1. The short version

- **Pro:** changed your mind? Ask within **14 days** of buying and you get a full refund, no questions asked.
- **Bands (yearly or monthly):** ask within **14 days** of your first payment, or of a yearly renewal, for a full refund of that payment. Monthly renewals are not refunded. Cancel any time to stop future renewals.
- To ask, write to {{SUPPORT_EMAIL}} or use the link in your Polar receipt.

## 2. Your legal right of withdrawal (EU consumers)

Under EU consumer law (the Consumer Rights Directive 2011/83/EU, and chapter 6 of the Finnish Consumer Protection Act), a consumer who buys online normally has **14 days to withdraw** from the contract without giving a reason.

**Pro (digital content).** Pro is digital content that is unlocked on your account as soon as the payment goes through. At checkout you are asked to:

1. agree that Pro is made available to you immediately, before the 14-day withdrawal period ends, and
2. acknowledge that you therefore **lose your legal right of withdrawal** once Pro is unlocked.

Polar then confirms this in your receipt by email. If you give that consent and acknowledgement, the legal right of withdrawal ends when Pro is unlocked (Directive 2011/83/EU, article 16(m)). If you do not give them, Pro cannot be unlocked straight away. **Our voluntary refund in section 3 gives you 14 days anyway**, so in practice you lose nothing.

**Bands (digital service).** Bands is a subscription to a hosted service, paid yearly or monthly. You have 14 days from your first purchase to withdraw. If you asked for Bands to start at once, the law would allow us to charge for the days you used it (article 14(3)); **we don't**: section 3 refunds the full amount.

**How to withdraw.** Tell us or Polar clearly that you are withdrawing, before the period ends, for example by email to {{SUPPORT_EMAIL}}. You can use the model withdrawal form below, but you do not have to. Refunds are made through Polar to the payment method you used, within 14 days of your request, at no cost to you.

### Model withdrawal form

> To Ville Jokinen, {{POSTAL_ADDRESS}}, Finland, {{SUPPORT_EMAIL}}:
>
> I hereby give notice that I withdraw from my contract for the following digital content / service: [Pro / Bands]
>
> Ordered on: [date] · Polar order number: [number]
>
> Name: [your name] · Account email: [your email]
>
> Date: [date]

## 3. Our voluntary refunds

These are on top of your legal rights and do not reduce them.

- **Pro: 14-day no-questions refund.** Write within 14 days of buying and we refund you in full, whatever the reason, even though you gave up the legal right of withdrawal at checkout. Pro is switched off on your account once the refund is made. One refund per person for Pro; if you buy it again later, this offer does not apply a second time.
- **Bands: 14 days after your first payment and after each yearly renewal.** Write within that time and we refund that payment in full. Bands then ends at once, and your rooms become read-only as described in section 4. A monthly renewal is not refunded: cancel before it to avoid the next charge.
- **Faults.** If Pro or Bands does not work as described and we cannot fix it within a reasonable time, you are entitled to a price reduction or a refund under consumer law (the Digital Content Directive 2019/770, chapter 5 a of the Finnish Consumer Protection Act), however long ago you bought it. Contact us first so we can try to fix it.
- **If we end the service.** If we stop the Bands service or remove a significant part of it, we refund the unused part of your paid period, as the [Terms of Service](terms.md) say.

Outside these cases, payments are not refunded.

## 4. Cancelling Bands

- **How:** in Polar's customer portal, linked from Settings → Account in the app and from your receipt. You can cancel at any time, and you can do it in as few steps as it took to subscribe.
- **What cancelling does:** it stops the next renewal. Bands stays active until the end of the period you have paid for, the current month or year. There is no partial refund for the rest of the period, except as section 3 says.
- **After the period ends** (or a renewal payment fails and is not fixed within 7 days):
  - every room you own becomes **read-only**. All members can still open, play and practise the songs, read notes and history, download recordings and make a personal copy of any song;
  - nobody can edit songs, add recordings or notes, or invite new members;
  - **the rooms are not deleted** because the subscription ended. Subscribe again, or hand a room over to a member who has Bands, and it is fully editable again at once.
- **Before a yearly renewal**, Polar emails you a reminder with the date and price. {{CHECK_POLAR_RENEWAL_REMINDER}}

## 5. Chargebacks

Please contact us before disputing a payment with your bank: refunds through us or Polar are faster. If a payment is charged back, the purchase is treated as refunded (Pro is switched off, or Bands ends).

## 6. Contact

Ville Jokinen, {{POSTAL_ADDRESS}}, Finland. Email: {{SUPPORT_EMAIL}}. Web: {{DOMAIN}}.

If we cannot settle a disagreement, a consumer in Finland can contact the consumer advisory service ([kkv.fi](https://www.kkv.fi/en/consumer-affairs/consumer-advisory-services/)) and the Consumer Disputes Board ([kuluttajariita.fi](https://www.kuluttajariita.fi/en/)). Consumers elsewhere in the EU can contact the European Consumer Centre in their country.

---

## Setup notes for the Polar checkout (not for publishing)

Delete this section before publishing. It lists what the checkout must do for section 2 to hold.

1. **Express consent and acknowledgement for Pro.** Before payment, the checkout must show an unticked checkbox (or an equivalent active step) with wording such as: _"I want Pro unlocked immediately. I understand that I lose my right of withdrawal once it is unlocked."_ Pro must not be unlocked without it. Check whether Polar's checkout offers this; if it does not, the consent has to be collected in the app before the checkout opens, and stored with the order (the account id and a timestamp).
2. **Request to start Bands at once.** For Bands, the checkout should record that the buyer asked for the service to start immediately (article 7(3)/8(8)). Because section 3 refunds in full within 14 days, this matters only if the voluntary policy changes.
3. **Confirmation on a durable medium.** The receipt email must confirm the consent and acknowledgement (article 8(7)(b)). Check that Polar's receipt does this, or whether a custom receipt field or our own confirmation email is needed.
4. **Withdrawal information before purchase.** The checkout page or the product page must link to this page and show the model withdrawal form's information (article 6(1)(h)).
5. **Refunds trigger the app.** A refund or chargeback in Polar must reach the server (Polar webhook, docs/28 E3) so Pro is switched off and Bands ends.
6. **Cancellation path.** The customer portal link must be in the app and in every receipt, so cancelling is as easy as subscribing.
7. **Renewal reminder.** Confirm that Polar sends a reminder before each yearly renewal; some EU countries require one for automatically renewing contracts.
