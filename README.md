# ڤايبز Vibezzz

An Iraqi app where families and groups of friends plan outings together and save at the places they go: someone suggests a place, everyone raises a hand, and members with a plan unlock "buy one, get one" offers with a QR code.

## What is here

- `site/` is the app as it runs on Cloudflare Pages.
  - `index.html` is the whole app (V3).
  - `_worker.js` is a small data store in Cloudflare D1. It holds families, friends groups, outings, chat and invites.
  - The manifest and icons let a phone add the app to its home screen.
- `tools/site.mjs` and `.github/workflows/site.yml` deploy `site/` to Cloudflare on every push to `main`. The first run also creates the Pages project `vibez` and the D1 database `vibez-data`.
- `tests/` checks the app's journeys and buttons, plus two phones sharing one family through the data store (`cd tests && npm i && npm test`).
- `server-v2/` is the full V2 server for launch (Workers + D1): roles, payments, signed QR codes and merchants. It is **not deployed yet**. Deploying it waits on decisions about payment accounts (Zain Cash, AsiaPay) and the SMS provider.

## Setup on Cloudflare (once)

The repository secret `CLOUDFLARE_API_TOKEN` needs these two permissions:

- **Cloudflare Pages: Edit**
- **D1: Edit**

After you add the secret, run **Actions → Put Vibez on Cloudflare → Run workflow**. The run's summary shows the app's address.

## How the data store keeps people apart

- Each phone makes a private device key on its first visit. Its user id is a hash of that key.
- A person can write only their own saved state and their own member record.
- Only the head of a family or the owner of a friends group can change the group itself.
- Only members can add outings, chat messages and redemptions. An outing can be deleted only by the person who suggested it or by the owner.
- Invites cannot be listed, and no one can read another person's saved state.

This is the trial setup. Sign-in by phone code, payments and the merchant's QR scanner come with `server-v2/`.

## Place photos

Each place shows a default photo for its type until the place uploads its own from the Vibez Business app, which comes later. The photo is 16:9; the upload will be 1600×900 and cropped to fit.
