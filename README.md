# Ledger Line

Keep your quarterly tax records by phone. Call, say "I paid a hundred and eighty pounds for the boiler at Mill Lane", hear it read back, say yes, and it is filed under the right HMRC category with the date and amount.

About 1.08 million more UK sole traders and landlords must keep digital records from April 2027 ([HMRC, October 2026](https://www.gov.uk/government/news/sole-traders-and-landlords-earning-more-than-30000-urged-to-act-now)). Many do their paperwork in a van or on a doorstep, not at a desk. Everyone has a phone.

## How a call works

1. Twilio answers and opens a [Conversation Relay](https://www.twilio.com/docs/voice/conversationrelay) session to a Cloudflare Worker.
2. The caller keys in a PIN. It goes from the keypad to the PIN check and never reaches the language model.
3. The language model works out the category, date and amount, and calls one of seven tools. Its words stream back as they are written.
4. The caller can open the web page with the same number and PIN to see totals and download a spreadsheet.

## What makes it safe to use for tax records

- **Nothing is saved on a guess.** A change is staged, read back, and can only be confirmed after the caller has spoken again. `src/ledger.js` enforces this, not the prompt.
- **Figures come from code.** Categories, periods, deadlines and totals are in `src/mtd.js`, with tests. The model never does the adding up.
- **Interruptions work.** If you talk over it, it stops, and it knows the last thing you heard.
- **Phone numbers are not stored.** Records are kept under a keyed hash of the number. Five wrong PINs lock the account for 15 minutes.
- **Requests are checked.** Calls must carry a valid Twilio signature, and there are daily call and per-call limits.

It does not send anything to HMRC and does not give tax advice.

## Run it

```bash
npm install
npm test                # rules, ledger, PIN, conversation
node test/e2e.mjs       # a whole call against a local worker and a stand-in model
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put LINK_SECRET        # any long random string
npm run deploy
```

Then set your Twilio number's voice webhook to `https://<your-worker>/voice` (HTTP POST). Conversation Relay must be switched on in the Twilio console first.

MIT licence.
