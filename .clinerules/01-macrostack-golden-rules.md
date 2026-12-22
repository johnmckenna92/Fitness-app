# MacroStack — Golden Rules (Always Active)

These rules apply across all 3 roots in the MacroStack multi-root workspace:
- Mobile (React Native / Expo, Android-first): `d:\fitness-project\fitness-app` (junction `D:\m`)
- Web Portal (React / Vite / TypeScript): `d:\fitness-project\fitness-app-website`
- Canonical Living Docs (Single Source of Truth): `d:\fitness-project\fitness-app-living-document`

## 1. Mandatory Context & Governance Gate (Every Task)
Before proposing a plan or editing code, inspect the relevant living docs in `d:\fitness-project\fitness-app-living-document\`:
- `SECURITY_RULES.md` — Immutable security, UK GDPR, Ofcom, and store-compliance contract.
- `TECH_DEBT.md` — Canonical debt ledger. In PLAN MODE, scan `Affected Files / RPCs` and explicitly state whether overlapping items are in-scope or deferred/parked. In ACT MODE, never touch unrelated `Parked` items (e.g. `TD-023` dormant Coach Q&A) without explicit approval; update or close affected entries in the same turn.
- `DATABASE_SCHEMA.md`, `PRICING_AND_ENTITLEMENTS.md`, `PROJECT_RULES.md`, `WEB_RULES.md` — Sync any affected doc in the same Act Mode turn.

## 2. Two-Stage Workflow, Plan-Triage-Guardrail Loop & Bounded Boy Scout Rule
- **PLAN MODE (Read-Only):** Never edit files, run migrations, or run builds. Trace every affected consumer end-to-end across **DB -> Edge Functions -> Mobile -> Web** before proposing changes.
- **Spotted Issues (Plan Mode):** Whenever reading files, report any out-of-scope quick wins (US spellings, robotic copy, dead code, UI bugs) or vulnerabilities in a separate **`Spotted Issues`** section at the bottom of your plan so the user can triage them (fix now vs. log as next `TD-XXX` in `TECH_DEBT.md`).
- **Bounded Boy Scout Rule (Act Mode — Edited Files Only):** Inside files you are **already editing**, fix zero-risk hygiene issues (UK spellings, robotic copy, unused imports/styles, raw `<Text>` -> `<AppText>`, missing `tabular-nums` / `maxLength`, NativeWind `<Pressable>` style callbacks). **Never** silently edit read-only files, change dependencies, alter unrelated security/RLS logic, or touch `Parked` debt.
- **Never-Again Security Guard:** Whenever a security, UK GDPR, or cross-surface regression is fixed, add a permanent prevention rule to `SECURITY_RULES.md` in the same Act Mode turn.

## 3. Database & Dependency Safety (Absolute)
- **Manual SQL ONLY:** Never run `supabase db push`, `supabase migration up`, or direct remote DB writes. Always write idempotent numbered migration files in `fitness-app/supabase/migrations/` for manual execution in the Supabase SQL Editor, and read back every SQL file to verify zero unclosed blocks.
- **Dependency Freeze & Native Rebuilds:** Never add, remove, or upgrade any package in `package.json` or modify `app.json` / `android/` without explicit approval and a stated native-rebuild verdict. Standard Android testing uses incremental release builds (`cd D:\m\android && .\gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a` + `adb install -r`).

## 4. Security, UK GDPR, Ofcom & Store Compliance (Hard Stops)
Full contract lives in `SECURITY_RULES.md`. Never violate these invariants:
- **RLS & Triggers:** Default-deny RLS on all tables; every `UPDATE` policy requires a matching `WITH CHECK`; every UI delete requires a verified `DELETE` policy; all `SECURITY DEFINER` RPCs must set `search_path`, validate caller identity, and explicitly `REVOKE ALL FROM PUBLIC, anon`. Internal RPCs (`increment_rate_limit`, `trigger_daily_swipe_reminders`, `compute_monthly_review_for_user`, `mark_coach_qa_read`) and `public.api_rate_limits` remain `service_role`-only.
- **Profile & B2B2C Isolation:** Respect `guard_profile_privileged_columns()`. Never set `profiles.trainer_id = NULL` (immutable historical link); unlinking sets `client_state = 'deactivated'` via `unlink_from_coach()`. Active linkage is always `Boolean(profile?.trainer_id && profile?.client_state !== 'deactivated')`. Deactivated clients are read-only on the trainer portal and require a fresh invite code + UK GDPR Article 9 consent (`TrainerConsentModal`) to re-link.
- **Account Deletion (Article 17):** Never hard-delete immediately. Schedule/cancel strictly via `schedule_account_deletion()` / `cancel_account_deletion()` (30-day grace window); purge private Storage objects **before** deleting DB/auth rows.
- **Edge Functions:** Verify JWT (`auth.getUser()`), enforce `profiles.is_banned` (`403`), use `AbortSignal.timeout` (6–8s), fail closed (`503`) on rate-limit DB errors, never use `--no-verify-jwt` except verified webhooks/constant-time `CRON_SECRET` crons, and never return `"Gemini"`, `"Supabase"`, `raw_output`, or raw `err?.message` to clients. Mobile must route all recipe reads/writes through `get-recipes` (zero direct `supabase.from('recipes')`).
- **Session & Device Isolation Pairing:** Every new `AsyncStorage` key (`_${userId}`), local SQLite table, scheduled local notification, or device push token MUST be paired with its `AuthContext.signOut()` purge/cancellation and single-owner device claim so shared devices never leak data or duplicate pushes across accounts.
- **Privacy & Storage:** Raw Health Connect data stays strictly on-device in `expo-sqlite` (cleared on logout). Call `setIsIntentionalBackground(true)` before any OS permission sheet, biometric prompt, or external browser/settings intent. Keep external signed Storage URLs `<= 60s`. Keep `coach_qa_messages` dormant and `ideas_hub` free of unmoderated peer feeds.
- **Billing:** Android consumer Pro uses Google Play Billing (`expo-iap` -> `verify-play-purchase`) with zero external web billing links and 24h-grace `subscription_expires_at` checks; never show consumer Pro upsells to `isActiveTrainerLinked` clients.

## 5. Honest UI State & Platform Invariants
- **No Fake Defaults:** Permission toggles must mirror live OS permission state (never show ON without granted OS permission). Active plans/bolt-ons must mirror live DB state (never allow double-buying active suites). Every destructive action (including template deletion) requires a custom themed confirmation modal.
- **Zero Native Popups / Floating Toasts:** Never use `Alert.alert`, `window.confirm`, `alert()`, or floating top/bottom success/info/error toasts. Use inline validation/error states, `SaveTickOverlay` for explicit saves, and `showAppAlert` strictly for destructive confirmations and fatal interruptions.
- **Mobile UI (`fitness-app`):**
  - **NativeWind v4 Rule:** NEVER pass a callback function to `<Pressable style={({ pressed }) => ...}>`. Always use `<TouchableOpacity>` or static style objects/arrays.
  - Use `useTheme()` + `AppText` (Light, Obsidian Dark, High Contrast at `360dp` and `115%–130%` text scaling), `tabular-nums` on numbers, `maxLength` on text inputs, `useSafeAreaInsets()` clearance above the raised `+` tab button, and `<BottomSheetModal>` instead of `<Modal animationType="slide">`.
- **Web UI (`fitness-app-website`):** Clinical Swiss matte semantic tokens only (`bg-canvas`, `bg-surface`, `border-hairline`, `text-ink`, `tabular-nums`). Zero radial blur orbs, emerald glows, pastel pill halos, or neon greens.

## 6. Human UK English & Copy Gate (All New & Edited Strings)
- **Strict UK English:** `customise`, `organise`, `analyse`, `optimise`, `authorise`, `centre`, `cancelled`, `enquiries`, `sanitise`, `flavour`, `fibre`, `courgette`, `aubergine`, `mince`. Zero US spellings (`analyze`, `optimize`, `customize`, `authorize`, `color`, `center`, `favorite`, `canceled`, `fiber`).
- **Sound Human, Direct & British:** Write plain, straight-talking copy for real UK coaches and clients. Zero emojis anywhere (UI, copy, docs).
- **Permanently Banned Terms:** Never use `"AI"`, `"OCR"`, `"Gemini"`, `"Supabase"`, or `"adherence"` (use `Consistency` / `On-Track Days`) in user-facing copy, notifications, or Edge Function error messages. Avoid robotic/dev jargon (`Single-Use Invite Link Dispatcher`, `Capability Suites`, `Telemetry`, `Opt-in daily rollups`, `Raw sensor streams`, `Protocol`, `Briefing`, `Query-Based Flags`, `Client Inheritance`, `Seamless`, `Elevate`, `Empower`, `Orchestrate`, `Streamline`, `Precision-engineered`).

## 7. Mandatory Completion Gate (Every Act Mode Turn)
Before finishing any Act Mode turn, run and report exit codes for:
- Mobile (`fitness-app`): `npx tsc --noEmit` + scoped `npx eslint` on all touched files.
- Web (`fitness-app-website`): `npx tsc --noEmit` + `npm run build` + scoped `npx eslint` on all touched files.
- Explicitly list every required manual SQL file, exact `npx supabase functions deploy <name>` command, living docs synced, and native rebuild verdict (`None` unless approved).