# Age ratings, export compliance and other declarations (Lift 1.0.0)

## Needs Ankit / legal skim

1. **Exercise content rights: needs Ankit's confirmation before submitting.** All 326 exercises in
   `convex/data/exercises.json` are tagged `"source": "Built With Science library"`. Their step-by-step text
   and cues, 321 thumbnails hot-linked from `app-static.builtwithscience.com` (plus one from
   `d1galkkj45ewjs.cloudfront.net`), and 294 YouTube video links all come from that source. Apple (5.2.1,
   5.2.2) and Play (Intellectual Property policy) both require the rights to third-party content. Confirm
   you have a licence or written permission from Built With Science to reuse the text and images in a
   distributed app. Without it, the honest answer to Apple's content-rights question is **No**: replace the
   content first. Hot-linking also means the images break or change whenever their CDN does.
2. **The Terms set the minimum age at 18.** The in-progress `public/terms.html` says "You must be at least 18
   years old to use Lift". Apple says that when your EULA's minimum age is above the calculated rating, you
   **must** override the rating to match. So either override the App Store rating to **18+**, or lower the
   Terms' age (e.g. 16). Recommendation: keep 18 and override, for consistency with the Play target audience
   and the health data.
3. **Medical/treatment answer.** I recommend "Infrequent". On its own that gives 13+ (reasoning below), and it
   doesn't matter if you override to 18+ anyway. If you'd rather not override, decide whether the rehab
   exercises' pain-guidance cues stay.
4. **"Unrestricted web access": answered No.** It depends on what `@exact/in-app-browser` is underneath
   (SFSafariViewController / ASWebAuthenticationSession on iOS, Custom Tabs on Android). It's only opened to
   fixed URLs and has no address bar for typing URLs. Confirm there's no address bar.
5. **Advertising: answered No**, even though YouTube's embedded player can show YouTube's own ads (see
   `data-safety.md`).
6. **iPad.** `mobile/app.json` sets `deviceFamily: ["iphone", "ipad"]`, but the README says desktop or large
   layouts aren't ported ("This is the phone layout"). An iPad build needs iPad screenshots (13" display)
   and has to look right on iPad (guideline 2.4.1 / 4.0). Decide: drop `ipad` for 1.0, or check every screen
   on an iPad simulator.
7. **Play permission declarations.** Check the **merged** Android manifest of the release build. If Exact adds
   `USE_EXACT_ALARM` or `SCHEDULE_EXACT_ALARM` (for the rest-timer and plan reminders), `FOREGROUND_SERVICE_*`
   (for the live-workout notification), or `AD_ID`, each needs its own Play Console declaration or removal.
   `USE_EXACT_ALARM` is only allowed for alarm and calendar apps.
8. **Trademark.** "Lift" is crowded in fitness (see `listing.md`). Doing a basic trademark search
   (USPTO, the Indian trade marks registry, EUIPO) for "LIFT" in class 9/41/42 before you spend on the brand is
   cheap insurance. This isn't legal advice.
9. **Export compliance** below is my reading of Apple's exemption for apps that only use the OS's
   encryption. It isn't legal advice.

## Apple App Store: age rating questionnaire (2025 format)

App Store Connect → App Information → Age Ratings → Set Up Age Ratings. The section and item names come from
Apple's "Age ratings values and definitions"; the exact wording is in App Store Connect.

### Step 1: In-app controls and capabilities

| Item | Answer | Reasoning |
|---|---|---|
| Parental Controls | **No** | |
| Age Assurance | **No** | No Declared Age Range API or age check. The 18+ requirement is in the Terms. |
| Unrestricted Web Access | **No** | Apple: "Users can navigate to any webpage within the app or freely browse the web." Lift's in-app browser opens only fixed destinations: `lift.ankithans.com/pair/<code>` for sign-in, OAuth consent pages (Google, WHOOP, Spotify), account permission pages, and an exercise's YouTube demo link. There's no address bar and no search; it's dismissed back to the app. (Needs Ankit #4) |
| User-Generated Content | **No** | Apple means "broad distribution of content created by users". Lift's notes and plans are private to their author. The only way out is the wall-display link, which the owner creates for their own screen. That's not distribution to other users. |
| Messaging and Chat | **No** | No user-to-user communication. |
| Advertising | **No** | No paid promotion in the app (Needs Ankit #5). |

### Step 2: Content descriptions

| Section › Item | Answer |
|---|---|
| Mature Themes › Profanity or Crude Humor | None |
| Mature Themes › Horror/Fear Themes | None |
| Mature Themes › Alcohol, Tobacco, or Drug Use or References | None |
| Medical or Wellness › **Medical or Treatment Information** | **Infrequent** (see below) |
| Medical or Wellness › **Health or Wellness Topics** | **Yes** |
| Sexuality or Nudity (all items) | None |
| Violence (all items, incl. Guns or Other Weapons) | None |
| Chance-Based Activities › Simulated Gambling, Contests | None |
| Chance-Based Activities › Gambling, Loot Boxes | No |

**Health or Wellness Topics = Yes → at least 9+.** Apple's definition is "self-care or lifestyle
recommendations… may include calorie tracking, dieting advice, or exercise recommendations". Lift recommends
exercises: program templates (`convex/data/templates.ts`), suggested sets, reps and rest per exercise, and the
readiness advice "Recovered: a good day to push your top sets" (`mobile/app.json` widget preview). So the
rating can't be 4+.

**Medical or Treatment Information = Infrequent → 13+.** Apple's definition is "diagnoses or guidance
around the management of medical conditions… treatment information". The library has 28 exercises in "Rehab"
categories (knee, elbow, shoulder, triceps), some with pain-management guidance, e.g. "Hold 30 seconds and
monitor pain so intensity does not exceed 3–4/10". That's small and occasional, but it is guidance on managing
an injury, so "Infrequent" is the honest answer. To get 9+ instead, remove or reword the rehab pain cues
and answer None.

**Calculated rating: 13+.** **Recommended final rating: override to 18+** to match the Terms (Needs Ankit #2).
Age Categories: **not** Made for Kids. Age Suitability URL: leave blank, or https://lift.ankithans.com/terms.

## Google Play: IARC content rating questionnaire

Play Console → App content → Content rating. Category: **"All Other App Types"** (Utility, Productivity,
Communication or Other). Lift isn't a game, social network, news app or content aggregator.

| Question area | Answer |
|---|---|
| Violence, blood, gore | No |
| Fear / horror | No |
| Sexuality, nudity | No |
| Language (profanity, crude humour) | No |
| Controlled substances (drugs, alcohol, tobacco) | No |
| Gambling (real or simulated) | No |
| Hate speech, symbols (e.g. swastikas) | No |
| Users can interact or exchange content with other users (chat, sharing images or audio) | **No** |
| Shares the user's current physical location with other users | **No** |
| Allows users to purchase digital goods | **No** |
| Unrestricted internet access / is a web browser or search engine | **No** (same reasoning as Apple) |
| Contains ads | No |

The exact IARC wording changes; answer by meaning. Expected result: **IARC 3+ / ESRB Everyone / PEGI 3 /
USK 0 / ClassInd L**. The content rating doesn't set who the app targets; that's the target audience below.

## Export compliance (encryption)

**iOS: add to Info.plist (main app *and* every extension's Info.plist):**

```xml
<key>ITSAppUsesNonExemptEncryption</key>
<false/>
```

Reasoning: Lift uses only encryption provided by the operating system. That means TLS for HTTPS and WSS
(URLSession, the WebSocket to Convex, and the in-app browser), and the Keychain to store the session's
refresh token. The SHA-256 used for pairing codes and token hashing (`convex/lib/crypto.ts`) runs on the
server and is hashing, not encryption. The app ships no proprietary or non-standard cryptography and no
crypto library of its own. Apple treats apps that "only use or access encryption within Apple's operating
system" as exempt, so no export documentation or French declaration is needed.

If App Store Connect still asks (because the key isn't in the build), answer: "What type of encryption
algorithms does your app implement?" → **None of the algorithms mentioned above**.

Check: `mobile/app.json` doesn't contain this key today, and the generated Info.plist comes from Exact
(`.exact/checkout` isn't in this worktree). Find how Exact passes custom Info.plist keys, or add the key
in a `before_build` patch (`mobile/tools/patches.mjs`), then confirm it with
`plutil -p Lift.app/Info.plist | grep ITSApp`.

**Google Play:** Play Console has no encryption questionnaire. If "Pricing & distribution" shows an
acknowledgement that the app complies with US export laws, tick it: the same OS-provided TLS reasoning
applies (mass-market, standard cryptography).

## Content rights (Apple: "Does your app contain, show, or access third-party content?")

**Answer: Yes, it accesses third-party content.** Then "Do you have all necessary rights?" is **Yes only after
Needs Ankit #1 is resolved.**

| Third-party content | How it's used | Status |
|---|---|---|
| Built With Science: exercise names, instructions, cues, thumbnails, demo-video links (326 exercises) | Bundled into the backend's seed data; images hot-linked from their CDN | **FLAG: confirm licence/permission** |
| YouTube videos | Exercise demo links open YouTube in the in-app browser. Music plays through YouTube's official embedded IFrame player, using the person's own YouTube account (`youtube.readonly`). | Official embed and API; YouTube's Terms of Service apply and are linked from the privacy policy |
| Spotify | Controls playback on the person's Spotify Connect devices through the Spotify Web API and shows their library metadata. Lift doesn't stream audio. | Official API; follow Spotify's Developer Terms (no caching beyond what's allowed, attribution/logo rules). Lift caches metadata for 5 minutes. |
| WHOOP data | The person's own data through WHOOP's API, with OAuth consent | WHOOP API terms |
| Google Calendar | The person's own calendar, with OAuth consent | Google API Services User Data Policy (Limited Use), linked from the privacy policy |
| Program templates (`convex/data/templates.ts`) | Generic splits (5-day ULPPL, 4-day upper/lower, 3-day full body) | Generic training structures, no third-party text |
| Fonts | The native app uses system fonts. The web loads Instrument Serif from Google Fonts (SIL OFL). | OK |

Brand use in the listing (WHOOP, Spotify, YouTube, Google Calendar) is descriptive ("connects to"), with a
non-affiliation line in the description. Don't put these names in the keyword field (guideline 2.3.7).

## Ads

- Apple: no ads; no IDFA; no ATT prompt.
- Play: **Contains ads: No.** Lift has no ad SDK, house ads or sponsored content (Needs Ankit #5 on YouTube's
  player).

## Government, financial and other special features

| Declaration | Answer |
|---|---|
| Play: Government apps | No. Lift isn't developed by or on behalf of a government. |
| Play: Financial features | This build includes spending, budgets, statement imports, optional bank alerts and read-only bank and investment views. Review the financial features declaration against this build before submission. |
| Play: News app | No |
| Play: COVID-19 contact tracing and status | No |
| Play: Health apps | See `data-safety.md` (Activity and Fitness; Nutrition and Weight Management; Sleep Management) |
| Play: Health Connect | Not used |
| Apple: Health/HealthKit entitlements | Not used. Don't add the HealthKit capability. |
| Apple: regulated medical device | No |
| Apple: Kids category | No |
| Apple: Sign in with Apple | **Required (guideline 4.8)**, see `reviewer-notes.md` |
| Apple/Play: Account deletion | **Required**, see `reviewer-notes.md` |
| Apple: Digital Services Act trader status (EU) | Ankit to declare. As an individual developer who distributes without charging, you can likely declare "not a trader". If you declare "trader", your address, phone and email are shown publicly in the EU. Decide before choosing EU storefronts. |

## Play: Target audience and content

- **Target age groups: 18 and over only.**
- **Why:**
  1. The Terms set a minimum age of 18.
  2. Lift handles health data (body measurements, WHOOP heart-rate variability, SpO2 and sleep). Keeping minors
     out avoids the extra obligations for children's and teens' data (Families policy, COPPA, the DPDP Act's
     verifiable parental consent for under-18s in India, GDPR-K).
  3. It connects to AI assistants and third-party accounts (WHOOP, Spotify, Google) whose own terms set
     minimum ages.
  4. Selecting any under-13 age group pulls the app into the Families policy (certified ad SDKs, etc.), which
     doesn't fit.
- "Could your app unintentionally appeal to children?" **No.** The store listing, imagery and content are
  aimed at adult strength training and planning, with no cartoon characters or games.

## Play: App access

**"All or some functionality is restricted" → provide instructions.** Everything is behind sign-in. The full
text to paste, with the demo account, is in `reviewer-notes.md`.
