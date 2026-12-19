# Linshdee launch checklist

Kar's list of what has to happen before Linshdee goes public, and what to
keep an eye on after. Tick things off by changing `[ ]` to `[x]`.

## The 3 must-dos for the legal pages

- [x] **Fill in the brackets** (done 18 Dec 2026: Kanika Luangmuninthone (the
  Linshdee team), hello@linshdee.com forwarding to Gmail, section 16 = English
  because only the summaries are in Lao) in `legal/privacy.html` and `legal/terms.html`:
  - `[operator]`: your full name, or your business name once it's registered.
  - `[contact email]`: an address you check, ideally a separate one such as
    hello@linshdee.com (Cloudflare Email Routing can forward it to your Gmail for free). Not your personal Gmail.
  - Terms section 16: choose whether the Lao or the English version wins if
    the two translations ever differ. Lao is the safer choice for users in
    Laos, but then the Lao text has to be checked carefully.
  - The yellow "Draft" banner was removed on 19 Dec 2026 at Kar's call, for the
    launch, before the legal check below. Still worth doing that check.
- [x] (19 Dec 2026) Terms + Privacy updated: public reviews, owners can claim
  or take down a listing (link at the bottom of every venue page), photo
  removal within 7 days.
- [ ] **Translate and check**: Lao "short version" boxes added 18 Dec 2026
  (Kar to proofread). Still open: put them into Lao (ideally
  the whole pages), and have someone who knows Lao law read both. The
  relevant law is the Law on Electronic Data Protection (2017). Claude is not
  a lawyer: the pages are a careful draft written from what the code does,
  not legal advice.
- [x] **Delete my account button** inside the app (built 17 Nov: You →
  Delete account at the bottom; functions/api/me/delete.js). It goes live
  with the next deploy. Email requests (people who can't get into the app)
  still have to be done by hand within 30 days.

## Before the App Store

- [ ] **Sign in with Apple.** Apple's rules say an iPhone app that offers
  Google sign-in must also offer Sign in with Apple (or a similar
  privacy-focused option). Plan it into stage 3.
- [ ] **Age rating 17+** when filling in the App Store form, because the app
  lists bars and alcohol.
- [ ] Privacy "nutrition label" in App Store Connect: answer it from
  `legal/privacy.html`. The two must match.
- [x] Buy linshdee.com (Cloudflare Registrar, 18 Dec 2026, about US$11/yr, auto-renew on).
- [x] (done 18 Dec 2026; www redirects to linshdee.com) Attach linshdee.com and www.linshdee.com to the muan project, and add both to
  the Google sign-in "Authorized JavaScript origins".

## Things to be wary of

**Promises.** Everything the app or these pages promise has to stay true.
A broken promise is the easiest thing for someone to use against you.
- If you add something that collects new data (friends, analytics, push
  notifications, comments), update the Privacy Policy **before** it ships.
- "Sponsored" must always be on paid placements. Never sell a spot in
  ແນະນຳ / Top lists without the label.
- Deletion requests: do them, within 30 days, and keep a note that you did.
- The welcome now says places are "added by hand", not "checked by us",
  because the newer venues are still unverified. Keep claims modest.

**Photos.** The biggest real risk. Only your own photos, or ones a venue said
yes to. Keep the message where they said yes (a screenshot is fine) in case
anyone asks later.

**Venue owners.** Before giving someone edit access, make sure they really
run the place. A fake "owner" could change a real business's hours or photos.

**Prizes and giveaways.** Rewards for doing something ("get the Bar Hopper
badge, get a free drink") are fine. Random draws ("check in to enter, one
winner gets...") can count as a lottery, which usually needs permission.
Ask before running one. The same goes for paid alcohol promotions: alcohol
advertising can have its own rules.

**Low numbers.** Done: people counts below 3 are never shown, in the app or
in the raw venue data. Keep it that way for any new stat.

**The business itself.** Once money comes in (sponsored slots, partners),
register a business and put its name in the terms as the operator, so the
responsibility sits with the business, not you personally. Also check
whether "Linshdee" can be registered as a trademark (we dropped "Paisaidee"
because paisaidee.com is a different Laos directory, running since about April 2026) with the Department of
Intellectual Property.

**Security.** The secrets in Cloudflare (Google, Cloudinary, OpenRouteService,
Cloudflare API token) must never go in the code or in screenshots. If one
leaks, change it straight away.
