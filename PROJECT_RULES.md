# Project Guardrails & Hard-Learned Fixes

## 🤖 AI & LLM Endpoints
- **Gemini Model Routing:**
  - Use **`gemini-3.8-flash`** for reasoning-heavy and extraction functions (`ai-coach-chat`, `coach-chat`, `fix-meal`, `extract-recipe-ocr`, `extract-recipe-url`, `ingredient-scanner`, `pt-plan`).
  - Use **`gemini-3.5-flash-lite`** for lightweight utility functions (`help-assistant`, `supply-chain`, `image-safety`).
  - Never use `gemini-2.5-flash` or old 1.5 endpoints (they return 404).
- **Shared AI Guard (`supabase/functions/_shared/aiGuard.ts`):**
  - Checks in order: (1) `public.system_config` `ai_enabled` kill switch (`503`), (2) `profiles.is_banned` (`403`), (3) `public.ai_usage_daily` per-tier daily caps (`Free` / `Pro` / `Athlete` or active `trial_ends_at > now()`): Coach `3/30/60`, Vision/OCR/Fix Meal `2/10/20`, Help Assistant `5/20/20`, Shopping Optimiser `2/5/10` (`429` on limit).
- **Compact User Dossier (`supabase/functions/_shared/userDossier.ts`):**
  - Intelligent Coach functions inject `buildUserDossier` (~1,000–1,500 tokens max) and cap conversation history to the last 6–8 messages.

## 🔐 External APIs & Auth
- **Static Proxy Gateway (Infrastructure):** All outbound requests to FatSecret MUST be routed through our dedicated proxy to bypass IP whitelisting limits (Error Code 21). The proxy runs on a Google Cloud Platform (GCP) `e2-micro VM with a static IP` `(34.63.211.58)`, running tinyproxy on port `7777`. Edge Functions must route traffic here via `Deno.createHttpClient({ proxy: { url: "[http://34.63.211.58:7777](http://34.63.211.58:7777)" } })`
- **No Automated Scraping:** The proxy is for user-driven requests only (e.g., live searches, recipe clicks) and automated batch scraping scripts are strictly forbidden to protect the API license.
- **FatSecret OAuth:** Always use `https://oauth.fatsecret.com/connect/token` (never include `.api` in the subdomain to avoid DNS lookup failures).
- **FatSecret Scopes & Methods:** 
  - Scope must strictly be set to `basic` (`scope: "basic"`). Never request `basic barcode` or combined scopes, which trigger an `invalid_scope` 400 Bad Request error.
  - FatSecret REST requests (`platform.fatsecret.com/rest/server.api`) with query string parameters should use HTTP `GET`.
  - **Parameter Isolation per Method**: FatSecret REST endpoints reject invalid parameter combinations with a 400 Bad Request. When querying `food.find_id_for_barcode`, ONLY pass `barcode` (and `method`, `format`). Never mix `search_expression` or pagination into barcode lookups.
  - **FatSecret IP Whitelisting (Error Code 21):** In the FatSecret Developer Console (platform.fatsecret.com), ensure the "Allowed IP Addresses" / "IP Restriction" field is left empty/disabled so requests originating from dynamic cloud/Supabase Edge Function IP addresses are not rejected with `code: 21` (`Invalid IP address detected`).
- **Supabase Edge Functions:** 
  - Never import `@supabase/functions-js/edge-runtime.d.ts` in Edge Functions; use `jsr:@supabase/supabase-js@^2` directly.
  - Never use trailing slashes in Deno import map JSR specifiers.
  - Always include CORS headers in responses (`corsHeaders`).
  - **Proxy Fetch Timeouts & Barcode Fallback:** All outbound proxied FatSecret `fetch()` calls in Edge Functions MUST include `signal: AbortSignal.timeout(...)` (6–8s) so a stalled GCP proxy fails fast instead of hanging until Supabase's 150s `IDLE_TIMEOUT`. `fatsecret-lookup` must fall back to OpenFoodFacts when the proxy is unreachable on barcode lookups.
  - **Edge-Level HTTPS Image Enforcement**: Both `get-recipes` and `fatsecret-lookup` Edge Functions must sanitize all extracted media URLs using `enforceHttps` before returning payloads to protect iOS ATS and Android 9+ cleartext security requirements.
  - **Edge Function Deployment Rule:** Whenever you (the AI agent) create or modify a Deno Edge Function in the `supabase/functions/` directory, you MUST explicitly instruct the user to deploy the changes by outputting the exact deployment command in your final response (e.g., `npx supabase functions deploy <function_name>`). Never assume the user will remember to deploy.
  - **Terminal Listing Rule:** Always exclude `node_modules`, `.git`, `.expo`, and `android/build` from recursive terminal directory listings.

## 🏢 B2B2C Architecture & Account Lifecycle (STRICT)
- **Trainer Linkage & Invites (No Email Invites):** The platform strictly uses Unique Invite Codes (e.g., `MS-XXXXXX`) stored in `public.trainer_invites`. Email-based auth invites are deprecated. Registration MUST query the code, extract the trainer's UUID, inject it into `profiles.trainer_id`, and mark the code as `used`.
- **Standalone vs. Trainer-Linked Clients:**
  - *Active Trainer-Linked Check:* Always evaluate active coaching linkage as `isActiveTrainerLinked = Boolean(profile?.trainer_id && profile?.client_state !== 'deactivated')` (since `trainer_id` is never set to `null` upon unlinking).
  - *Standalone clients* (`!isActiveTrainerLinked`) manage their own macros and can upgrade to Pro/Athlete.
  - *Trainer-Linked clients* (`isActiveTrainerLinked`) have their macros locked to a read-only "Coach Managed" state (unless `self_managed_macros` is enabled) and MUST NOT receive consumer Pro upsell prompts.
- **Roster Deactivation (Never Nullify Trainer ID):** A client's `trainer_id` is a permanent historical link and MUST NEVER be set to `null` to remove them from a roster. Instead, roster removal updates `profiles.client_state` to `'frozen'` or `'deactivated'` (which frees the trainer's license seat).
- **Account Deletion (No Immediate Deletes):** Immediate hard-deletes or immediate soft-deletes are forbidden. Account deletion MUST trigger a 3-day scheduled soft-delete (`account_status: "pending_deletion"` with a `deleted_at` timestamp).
- **Client-Initiated Coach Unlinking:** Clients can sever an active coaching relationship via `app/account-security.tsx`. This updates `public.profiles` with `{ client_state: 'deactivated' }`. Under NO circumstances should `trainer_id` be set to `null` (it serves as an immutable historical record). After updating, `refreshProfile()` is immediately called to downgrade the UI to the standalone tier and re-enable self-guided targets.


## 📱 Architecture & App State
- Mobile app (`fitness-app`) communicates with Supabase Edge Functions (`coach-chat`, `fatsecret-lookup`, `get-recipes`).
- Ensure request bodies match expected keys (`query`, `food_id`, `message`).

## 🍲 Recipe Engine & External Provider Architecture
- **Unified Edge Function (`get-recipes`)**:
  - The mobile app (`fitness-app`) strictly routes both the Swipe Deck and the Recipe Catalog through the `get-recipes` Edge Function.
  - Direct database queries against `supabase.from('recipes')` are strictly prohibited on the client.
  - Supports `action: "search" | "get_recipe" | "fetch_catalog" | "fetch_deck"`.
  - Seamlessly blends internal Supabase database recipes and external FatSecret API meals (`recipes.search`).
  - Fetches single recipe details (`recipe.get` for `fatsecret_` prefixes, local DB for numeric IDs) via `fetchRecipeById`.
- **Recipe Identifiers & Typing**:
  - `Recipe.id` and `UnifiedRecipe.id` must be typed as `string | number` across `types/recipe.ts` and `types/database.ts` to accommodate external alphanumeric IDs (e.g., `fatsecret_12345`).
- **Recipe Image Protocol Enforcement (ATS & Android Cleartext) & Resilient Extraction**:
  - All recipe images (FatSecret, third-party CDN, or internal) must be forced to HTTPS via `enforceHttps` in the Edge Function and front-end helpers to prevent blocked loads on iOS App Transport Security and Android 9+ cleartext restrictions.
  - FatSecret image responses exhibit multiple schema shapes: direct string URL, nested objects, and nested collections. Edge Functions and client normalizers must use deep defensive extraction checking strings, object keys, and arrays without throwing on `.trim()`.
  - Front-end image renderers must maintain a `hasImageError` state with `onError={() => setHasImageError(true)}` to gracefully render fallback icons.
- **Swipe Deck Data Fetching & Per-Meal Target Normalization**:
  - Daily macro goals must always be converted to single-meal targets by dividing by `mealsPerDay` (default 3) before querying `get-recipes` (`action: "fetch_deck"`). 
  - Edge Function local queries must incorporate a relaxed fallback mechanism if tight multi-macro range checks return 0 recipes.

## 🗄️ Database Architecture, Multi-Tenancy (B2B2C) & RLS (UK GDPR)
- **RBAC & Multi-Tenancy Columns on `public.profiles`:**
  - `role`: Role `'client'` | `'trainer'`, default `'client'`, constrained by check constraint.
  - `trainer_id`: UUID self-reference to `public.profiles(id)` linking clients to their assigned trainer.
  - `stripe_customer_id`: Text tracking customer Stripe entity.
  - `subscription_tier`: Text tracking user subscription tier.
- **Strict Row Level Security (RLS) Strategy:**
  - **GDPR Special Category Health Isolation:** Client health records (food logs, weight, daily macros) must never be accessible across unauthorized boundaries.
  - **`profiles` Access Control:**
    - Clients are restricted strictly to `auth.uid() = id` and reading their assigned coach (`id IN (SELECT trainer_id FROM public.profiles WHERE id = auth.uid())`).
    - Trainers are permitted to read and update assigned client profiles where `trainer_id = auth.uid()`.
  - **`daily_logs` Access Control:**
    - Clients can CRUD their own food records strictly where `auth.uid() = user_id`.
    - Trainers can read and update logs where the client belongs to them via subquery:
      `EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = daily_logs.user_id AND profiles.trainer_id = auth.uid())`.
  - **Indexes for RLS Performance:** Always maintain indexes on `profiles(trainer_id)`, `profiles(role)`, `daily_logs(user_id)`, and `daily_logs(user_id, logged_at)` to keep RLS policy checks performant.
- **Frontend Profile Fetching:**
  - **Relational Profile Fetches:** When fetching a client's profile on the frontend, the query MUST explicitly join the assigned trainer's data using the foreign key relationship: `.select('*, trainer:profiles!trainer_id(*)')`. Defaulting to `.select('*')` is forbidden as it drops the coach's branding and protocol notes.

## 🔀 Role-Based Access Control (RBAC) & Routing
- **Dynamic Routing Gateway**: Handled strictly via interceptor in `app/_layout.tsx`.
  - **Trainer**: Bypasses onboarding; dynamically routed to `/(trainer-tabs)`. Intercepts client tab navigation and redirects to `/(trainer-tabs)`.
  - **Client**: Must pass onboarding gates (height, weight, goals); routed to `/(tabs)`. Intercepts trainer tab navigation and redirects to `/(tabs)`.
  - **Unauthenticated**: Defaults strictly to `/(auth)`.
- **Auth Context (`ctx/AuthContext.tsx`)**: Fetches and exposes `role` (`'client' | 'trainer' | null`) directly from the `profiles` table to drive frontend navigation and authorization.

## 🎯 Trainer UI & Dynamic RAG Methodology
- **Step Tracker RAG Pacing (`utils/healthSync.ts` — `calculateStepsRAG`):**
  - Evaluates steps on-device against target using a time-aware waking window (`07:00`–`22:00`, 15 hours).
  - **Morning Grace Period (`< 10:00`):** Never flags `'red'` before 10:00 AM (`'green'` if target met, else `'amber'`).
  - **Midday Trajectory (`10:00`–`21:59`):** Computes `expectedSteps = target * elapsedFraction`. `'green'` if `>= expectedSteps * 0.85`; `'amber'` if `>= expectedSteps * 0.45` or `hour < 14` (never flags `'red'` before 14:00); `'red'` only from 14:00 onward when `< 45%` of expected pace.
  - **End-of-Day (`>= 22:00`):** `'green'` `>= 100%`, `'amber'` `>= 75%`, `'red'` `< 75%`.

- **Adherence Calculation Logic (`calculateClientRAG`)**:
  - **Data Source**: Aggregated calories and protein from `daily_logs` filtered for the current date (`logged_at` >= startOfDay and <= endOfDay).
  - **Targets & Thresholds**: Client targets from `profiles` (`target_calories`, `target_protein`, `macro_variance`).
  - **RAG Status Rules**:
    - **Red (`error`)**: 0 calories logged today (`daily_logs.length === 0 || totalCalories === 0`).
    - **Green (`success`)**: `Math.abs(totalCalories - targetCalories) / targetCalories <= (macro_variance / 100)`.
    - **Amber (`warning`)**: Logs exist, but calorie variance exceeds the allowed tolerance (`> macro_variance%`).
- **Client Card Component Pattern (`components/trainer/ClientCard.tsx`)**:
  - Horizontal card wrapped in `expo-router`'s `Link` (`/client/[id]`) with `asChild`.
  - Avatar with `expo-image` featuring an overlaid absolute RAG status indicator dot.
  - Interactive "Nudge" button with touch event propagation prevented (`e.stopPropagation()`) displaying feedback via `react-native-toast-message`.

## 🥗 Preference-Driven Recipe Personalization & Ranking
- **Personalized Weight Calculation (`calculateRecipeWeight`)**:
  - **Dietary Restrictions & Allergens**: Evaluated against `RESTRICTION_FORBIDDEN_TERMS`. Violation triggers heavy penalty (`-2000`) and removes recipe under `strictDietaryFilter`. Explicit tag match grants bonus (`+25`).
  - **Palate Alignment**: Favorite/liked ingredients `+5`; disliked `-10`. Liked tags `+4`; disliked `-8`.
  - **Macro Goals Alignment**: Targets divided across `meals_per_day`. Calorie deviation <= 15%: `+20`; <= 30%: `+10`; > 50%: `-15`. Protein target >= 90%: `+20`; >= 70%: `+10`; < 40%: `-15`.
  - **Look-Alike Dictionary Calibration**: Caloric/protein proximity within 20% of user swipe history grants `+10` points each.
  - **Pro Chrono-Nutrition**: Pro users receive time-of-day boost (`+18`) for morning, midday, afternoon, and evening recipes.
- **Evolving Swipe Preference Engine (EMA Recency Decay & Debounced Sync)**:
  - **Recency Decay Factor (`0.88`)**: Tag and ingredient scores decay exponentially on every swipe (`score * 0.88`). Current swipe applies `+1.0` (like) or `-1.0` (dislike). Top tags/ingredients with score `>= 0.45` calibrate the active user dictionary.
  - **Macro Smoothing (EMA)**: `avgCalories = Math.round(avgCalories * 0.7 + recipeCalories * 0.3)` ensures immediate responsiveness to dietary bulks/cuts.
  - **Bounded History & Debounced Persistence**: `liked_recipe_ids` is capped at the last 50 interactions in local `AsyncStorage`, and remote sync to Supabase `user_preferences` is debounced (1.2s buffer) to prevent write-rate saturation.
  - **Child Swipe Deck Delegation**: `RecipeSwipeDeck` must NEVER execute direct database writes or `user_preferences` mutations; it delegates exclusively to parent swipe handlers that route through `recordRecipeSwipe`.
- **Rendering & Infinite-Loop Prevention Guardrails**:
  - `getDailyTargets(profile, true)` must be wrapped in `useMemo(() => getDailyTargets(profile, true), [profile])` whenever utilized inside hook dependency arrays.
  - Filter state updates (`FILTER_CHIPS`) must be debounced before invoking catalog queries.
- **Client & Edge Decoupling**: Raw recipes fetched via `get-recipes` Edge Function are scored and ranked client-side via `sortAndFilterRecipesByPreferences`.
- **Vector Mathematics Engine & Background Sync (`sync-swipes` Edge Function)**:
  - **Taste Profile Vectorization**: The `profiles.taste_profile` column uses a 1536-dimensional pgvector instance for AI-driven recipe matching. When null, it automatically initializes as a 1536-dimensional zero vector.
  - **Learning Rate (LR = 0.1)**: A fixed learning rate of `0.1` is applied globally to every swipe action.
  - **Vector Mathematical Formula**: For right swipes (+1), add `(recipe_embedding * 0.1)` to the user's vector; for left swipes (-1), subtract `(recipe_embedding * 0.1)`.
  - **Spherical Unit Normalization**: The final 1536-dimensional vector magnitude is computed via `magnitude = Math.sqrt(Σ(v[i]²))` and normalized to unit length (`v[i] = v[i] / magnitude`) before formatting as a string `[v0, v1, ...]` for `pgvector` insertion.
  - **Concurrency & Ledger Persistence Architecture**: The `sync-swipes` Edge Function validates JWT auth, extracts embeddings in batch, calculates vector adjustment in Deno memory, and executes `Promise.all` to atomically update `profiles.taste_profile` and bulk-insert ledger records into `public.swipes`, preventing race conditions.
- **Gesture Engine & Frontend Tinder Physics (`RecipeSwipeDeck.tsx`)**:
  - **Reanimated & Gesture Handler Architecture**: Cards run on the native UI thread using `Gesture.Pan()` and `react-native-reanimated` shared values (`translateX`, `translateY`).
  - **Dynamic Card Rotation & Overlay Badges**: X-axis drag applies interpolated rotation (`-22deg` to `22deg`) and smoothly interpolates LIKE (emerald) and PASS (rose) badge opacities based on `SWIPE_THRESHOLD` (`SCREEN_WIDTH * 0.28`).
  - **Fling & Spring Physics**: Card release triggers threshold checks (`translateX > SWIPE_THRESHOLD` or velocity `> 750`), completing swipe via `withTiming` off-screen, or returning smoothly to origin via `withSpring({ damping: 15, stiffness: 120 })`.
  - **Child Delegation & Bounded Memory Queue**: The child swipe deck delegates exclusively to `onSwipeRight` and `onSwipeLeft` handlers without direct database writes. Swipes are queued in RAM and local `AsyncStorage` (bounded to 50 items) and flushed via a `1.2s` debounce to the `sync-swipes` Edge Function.
- **Personalized Catalog & Vector Search Integration (`match_recipes_vector` RPC & `get-recipes`)**:
  - **RPC Invocation**: Requests with `action: "fetch_catalog"` to the `get-recipes` Edge Function extract the authenticated user ID and trigger the `match_recipes_vector` RPC with `p_threshold: 0.0`.
  - **HNSW Cosine Ranking & Automatic Exclusions**: Recipes are ranked by cosine similarity against `profiles.taste_profile`, while past swiped meals (`public.swipes`) and user allergens/exclusions (`profiles.hard_exclusions`) are filtered out at the database level.
  - **Resilient Fallback**: If unauthenticated or if the vector search yields 0 matches, the Edge Function seamlessly falls back to standard unified catalog retrieval.
  - **Spacious 1-per-Row Display**: `RecipeCatalog` strictly renders one card per row (`numColumns={1}`). Cards display an AI match badge (`% Match`) derived from the vector similarity score.

## 🛒 Hybrid Shopping List Persistence & Trainer Analytics
- **Offline-First Hybrid Architecture (`services/shoppingListService.ts`)**:
  - **Local Layer**: `AsyncStorage` guarantees instant zero-latency UI rendering and full offline supermarket checklist ticking.
  - **Cloud Sync Layer**: `public.shopping_lists` table tracks `raw_ingredients`, `sections`, `total_items`, `checked_items`, and `adherence_rate`.
  - **Read Strategy**: Local storage loads immediately; background check syncs newer Supabase state to device.
  - **Write Strategy**: Local state updates synchronously, debouncing upsert to Supabase (`user_id` unique conflict target).
- **Trainer Analytics & UK GDPR RLS**:
  - Client has full CRUD on own row (`auth.uid() = user_id`).
  - Assigned trainer has SELECT and UPDATE permission via roster subquery.
  - Trainer dashboard (`app/client/[id].tsx`) consumes `fetchClientShoppingList` to monitor client grocery procurement adherence and completed grocery items without cross-client leakage.

## 👤 Profile & User Settings Architecture
- **Modular Inline Cards over Monolithic Modals (`components/profile/`)**:
  - Profile preferences are segregated into 4 dedicated cards: `PersonalDetailsCard`, `NutritionTargetsCard`, `AppSettingsCard`, and `AccountSecurityCard`.
- **Explicit Save Action vs. Silent Device Persistence**:
  - Database mutations (`public.profiles`) must NOT auto-save on individual field edits or trigger intrusive "auto-saved" toasts.
  - Profile & nutrition state is staged locally and committed as an atomic batch using a single, prominent **"Save Changes"** action button.
  - Device-level preferences (Theme, Notifications) persist silently to `AsyncStorage` without user-facing toasts or interruption.
- **Elimination of AI & OCR Clutter in Settings**:
  - Settings screens must prioritize clean data entry and user agency; AI OCR plan scanners, background sync banners, or noisy auto-save toasts must not clutter account settings interfaces.

## 🎨 Theme Synchronization & UI Layout Standards
- **Theme-Driven Styling**:
  - No hardcoded hex colors or static color strings (e.g., 'black', '#4ade80') are allowed inside UI components. ALL colors must be driven dynamically by the active theme (Light/Dark/Auto) using the central theme configuration.
- **Standardized Bottom Sheet Modals (`components/BottomSheetModal.tsx`):**
  - Always use `<BottomSheetModal>`, which renders a native full-screen `<Modal statusBarTranslucent transparent animationType="none">` with independent animated backdrop fade-in/out and sheet `translateY` slide, waiting for the close animation callback before unmounting.
  - Enforces `maxHeight: '85%'`, internal `<ScrollView keyboardShouldPersistTaps="handled">`, iOS `KeyboardAvoidingView`, Android `Keyboard.addListener('keyboardDidShow' / 'keyboardDidHide')` explicit bottom offset, and `useSafeAreaInsets().bottom + 16` footer padding.
- **Full-Screen Notifications (`app/notifications.tsx`):**
  - Notifications render in a dedicated full-screen route (`app/notifications.tsx`) with top-left Back button, unread badges, mark-all-read, clear-all, and deep-link routing via `services/notificationService.ts` (replacing the old bottom-sheet drawer).
- **Full-Screen Subscription Tiers (`app/subscription.tsx`):**
  - Membership tiers (`Free`, `Pro`, `Athlete`) render on a dedicated full-screen route (`app/subscription.tsx`) with Back/Close header and safe-area padding (replacing the old floating `SubscriptionModal`).
- **Dedicated Daily Blueprint (`app/daily-blueprint.tsx`) & Calmer Command Centre:**
  - Detailed meal-by-meal macro breakdown, remaining targets, step/activity context, and 7/30-day adherence trends live on `app/daily-blueprint.tsx`, accessed by tapping `MacrosWidget` on the Command Centre (`app/(tabs)/index.tsx`).
- **Deterministic Weekly Review (`app/weekly-report.tsx`) & `admin-ops-trigger`:**
  - `public.weekly_reports` is read-only for clients and written server-side by the super-admin-gated `admin-ops-trigger` Edge Function (`generate_weekly_report`, `send_test_push`, `set_user_tier`). Free users see headline KPIs + locked trend preview CTA to `/subscription`; Pro/Athlete users see full trend graphs. Step KPIs/series hydrate on-device from `RollingActivityCache` when `avg_steps` is `0` to preserve the Zero-Medical-Data policy.
- **Push Token Registration & Deep-Linking (`services/pushNotificationService.ts`):**
  - `expo-notifications` is guarded at runtime (`getNotificationsModule()`) so Metro reloads on older dev-client APKs remain crash-free. Tokens register via `register_push_token(p_token, p_platform)` RPC, and notification taps route via `data.route` (`/weekly-report`, `/daily-blueprint`, `/subscription`) in `app/_layout.tsx`.
- **Combinable Recipe Filters (`components/RecipeFiltersModal.tsx` & `get-recipes`):**
  - `Meal Type` and `Protein` combine with `AND` logic alongside `Sort` (`Recommended`, `Fewest Ingredients`, `Highest Protein`, `Under 30 Mins`). `Fewest Ingredients` acts as a pure ascending `ingredients.length` sort with case-insensitive matching across `tags`, `title`, and `ingredients`.
- **14-Day Health Connect Step Backfill (`utils/wearableSync.ts` & `utils/healthSync.ts`):**
  - On initial Health Connect connection / first sync of the day, `fetchHealthConnectStepsBackfill(14)` reads the last 14 local calendar days (within Health Connect's 30-day window) and upserts them into on-device `RollingActivityCache` and `useAppStore.dailyStepsByDate` (never uploaded to Supabase).
- **Per-Date Zustand Caching (`store/useAppStore.ts`):**
  - Command Centre day switching reads from `dailyLogsByDate[dateStr]` and `weightLogsByDate[dateStr]` with stale-while-revalidate background refresh and non-blocking adjacent-day (`-1` / `+1`) prefetching.
- **Coach Trivial-Greeting Fast-Router:**
  - `coach-chat` and `ai-coach-chat` fast-route trivial greetings/acknowledgements (`< 25` chars without nutrition/meal/macro/plan intent) directly to `gemini-3.5-flash-lite` (skipping `buildUserDossier`) while keeping `enforceAiGuard` active.
- **Unified `Planner | Shop` Tab (`app/(tabs)/shopping-list.tsx`):**
  - Replaces standalone Shopping List + Shopping List History with a 2-way segmented control (`Planner` | `Shop`), 7-day weekly meal planner (`public.meal_plans`) with Saved Weekly Plans (`Reuse Week`), manual Active Shop staples, and 1-tap `Sync & Optimise from Planner` (calling `supply-chain` for UK pack-size optimisation). Command Centre includes `ActiveShopWidget` (`?tab=shop`).
- **Inline Unit Switchers:**
  - Global Metric/Imperial settings toggles are deprecated. Body measurements store strictly in metric (`kg`, `cm`) under the hood, with inline unit pill switchers (`kg | lbs | st` and `cm | ft`) directly on `PersonalDetailsCard` and `QuickWeightLogSheet`.
- **Global Theme Cascading**:
  - React Navigation tab containers do not automatically inherit React context theme backgrounds. `<Tabs>` must explicitly specify `sceneStyle: { backgroundColor: colors.background }` to prevent light/un-themed flashing.
- **Recipe Catalog 1-per-Row Architecture**:
  - `RecipeCatalog` strictly renders 1 card per row (`NUM_COLUMNS = 1`). Never revert to cramped 2-column grids.
- **Strict Ban on Native OS Alerts (`showAppAlert`)**:
  - All alerts, confirmation dialogs, notifications, and popups must use custom app-styled components matching the theme (`showAppAlert` or `CustomAlert`). Standard native OS/Android popups (`Alert.alert`) are strictly prohibited.
- **Unsaved Changes Navigation Guards**:
  - Staged profile and nutrition edits must be protected against accidental navigation loss. Screens with staged state must implement `usePreventRemove` alongside tab bar listener interception to prompt users before discarding edits.

## 🧠 AI Formatting & UK Supermarket Packaging Standards
- **Clean Markdown Display**:
  - All AI model responses (AI PT Coach, Meal Re-engineering, Ingredient Scanner) must render through `react-native-markdown-display` with custom obsidian dark theme styling. Raw Markdown syntax (e.g. `**`, `##`) must never leak directly into plain `<Text>` components.
- **UK-Localized Packaging & English Localization (`supply-chain` Edge Function)**:
  - Gemini shopping list prompts must strictly specify UK packaging sizes (grams, kg, ml, litres, 400g tins, 6-pack eggs, standard jar weights) and UK English spelling (`mince`, `courgette`, `aubergine`, `flavour`). Never output awkward single-item units like "1 unit of a gala apple".
- **Local Cache vs. DB Multi-Session Strategy**:
  - **Shopping List History**: Active shopping list cloud state tracks real-time adherence. Cleared shopping lists are archived locally in `AsyncStorage` to let users revisit past weeks without bloating cloud databases.
  - **AI Coaching History**: Chat sessions are managed multi-session locally with unique session IDs, timestamps, and an interactive history picker modal.

## ⚡ Resilience, Circuit Breakers & Database Recipe Caching
- **Strict ToS Compliance (24-Hour TTL):** Explicitly document that FatSecret API payload data MUST NEVER be stored as a permanent shadow database.
- **24-Hour Rolling Cache Rule:** When querying `public.recipes` by `fatsecret_recipe_id`, the Edge Function must check the `updated_at` timestamp. If the record is older than 24 hours, the system MUST fetch fresh data from the FatSecret API and `UPSERT` the database row to reset the 24-hour clock.
- **Client-Side Circuit Breaker (`utils/circuitBreaker.ts`)**:
  - Upstream API lookups must be guarded by `isCircuitBreakerOpen`, `recordCircuitFailure`, and `recordCircuitSuccess`.
  - When FatSecret returns IP restrictions (`Invalid IP address detected` / Error Code 21), 429 quota exhaustion, or repeated 5xx gateway errors, the breaker immediately trips for 60 seconds.
  - While tripped, live autocomplete debouncers and barcode scanners fail fast with helpful user alerts without firing HTTP requests.
- **Database-First Lazy Loading Recipe Cache (`get-recipes`)**:
  - Single external recipe lookups (`fatsecret_...`) must query `supabase.from('recipes')` before querying the external FatSecret API.
- **Throttled Catalog Pagination & Infinite Loop Guards**:
  - `handleEndReached` must be guarded by synchronous refs (`isFetchingMoreRef`, `isLoadingRef`) and memoized with `useCallback` to prevent multi-call storms.
  - In `RecipeSwipeDeck`, `onDeckEmpty` invocations must be guarded by `hasFiredEmptyRef` and strictly check `recipes.length > 0`.
- **Expo Router Navigation Guards & Error Boundaries**:
  - Do NOT import `usePreventRemove` from `@react-navigation/core` directly. Use `navigation.addListener('beforeRemove')` from `expo-router`'s `useNavigation()`.
  - Root `app/_layout.tsx` must re-export Expo Router's `ErrorBoundary`.
- **Barcode Scanner Guard & Non-Failing 404s**:
  - Barcode payloads must be sanitized with `.trim()` before dispatch to avoid FatSecret 400 Bad Request parameter rejections.
  - Normal "not found" or "invalid barcode" responses must NOT invoke `recordCircuitFailure`, reserving circuit breaker trips strictly for genuine upstream network or quota faults.
- **Strict Payload Guards (Input Character Ceilings)**:
  - All text input fields must enforce hard client-side `maxLength` ceilings to protect token usage and avoid bloating payload sizes.

## 🏢 Enterprise Overhaul & Multi-Tenant Architecture (Phase 4)
- **Modular Licenses & Add-on Feature Inheritance:**
  - Trainers configure purchased feature add-ons in `public.trainer_licenses.add_ons` (`["recipe_ocr", "cooking_mode", "ai_meal_planner"]`).
  - Clients inherit access to all add-on modules enabled on their linked trainer's license via `useTrainerLicenseAddons()` hook.
  - Client state machine:
    - `'active'`: Full platform access, consumes 1 trainer license seat.
    - `'frozen'`: Athlete paused or injured; maintains profile/logs and continues to consume 1 trainer license seat.
    - `'deactivated'`: Account archived/read-only; frees up the trainer license seat so trainer can onboard a replacement athlete without billing increases.
- **Dynamic Home Screen UI Architecture:**
  - Web dashboard writes tile/widget hierarchy into `public.trainer_ui_configs.home_layout` as a JSON array.
  - Mobile app fetches `home_layout` during initial load/cache and dynamically renders home screen tiles using `DynamicDashboardRenderer`.
  - Fallback layout: If `trainer_ui_configs` is null or empty, mobile app defaults to the standard default dashboard configuration.
- **Frictionless Ingestion: OCR Meal Scanner & Recipe URL Extractor:**
  - **OCR Meal Scanner**: Edge function uses `gemini-3.8-flash` Vision model to extract structured nutrition (`food_name`, `calories`, `protein`, `carbs`, `fats`, `serving_size`). App presents review & edit modal before persisting to `public.daily_logs`.
  - **URL Recipe Extractor**: Client pastes a recipe URL. Routed to `extract-recipe-url` Edge Function. The function fetches web HTML, cleans boilerplate, and uses `gemini-3.8-flash` to extract structured recipe data, standardized to UK packaging and metric units.
- **Cooking Mode Native Implementation:**
  - Gated by `"cooking_mode"` feature add-on in `trainer_licenses`.
  - Uses `expo-keep-awake` (`activateKeepAwakeAsync`) to keep the phone screen awake.
  - Uses `expo-speech` (`Speech.speak`) for text-to-speech read-aloud functionality with British English voice (`language: 'en-GB'`).
- **Zero-Medical Compliance: Health Data RAG Bypass:**
  - **Zero Raw Health Data Storage Policy**: Raw daily step counts, heart rates, distances, and sleep data MUST NEVER be uploaded, logged, or saved to Supabase to prevent medical data compliance and HIPAA/GDPR health-data liabilities.
  - On-device local evaluation: App reads daily step count locally, compares against target, and emits ONLY the status string (`'green'`, `'amber'`, or `'red'`).
  - **Telemetry Integrity (No False Red Status)**: When health permissions are missing, denied, or uninitialized, the app must NEVER emit or sync a synthetic `'red'` status to `public.client_health_metrics`. Cloud telemetry is strictly gated on active permission grants and verified device readings.

## 🩺 Wearable & Health Connect Integration Standards (Android 14+ / iOS)
- **Manifest & Expo CNG Architecture:**
  - `react-native-health-connect` v4 config plugin (`app.plugin.js`) only injects `ACTION_SHOW_PERMISSIONS_RATIONALE` on `.MainActivity` and the Android 14+ `ViewPermissionUsageActivity` activity alias. It does NOT declare permissions from plugin options.
  - All health permissions MUST be explicitly declared in `expo.android.permissions` in `app.json` (e.g. `android.permission.health.READ_STEPS`, `android.permission.health.READ_ACTIVE_CALORIES_BURNED`).
  - Health Connect requires `minSdkVersion: 26` enforced via `expo-build-properties` in `app.json`.
  - Android 14+ embeds Health Connect in system framework; apps without both `ViewPermissionUsageActivity` and `<uses-permission android:name="android.permission.health.*"/>` are hidden from the Health Connect app permissions registry.
- **Runtime Lifecycle & Permission Handshake:**
  - **Non-Interactive Silent Syncs**: Background lifecycles (`useFocusEffect`, `AppState` active, mount `useEffect`, pull-to-refresh) MUST pass `{ interactive: false }`, silently checking `getSdkStatus()` and `getGrantedPermissions()` without invoking `requestPermission()`.
  - **Explicit User-Initiated Consent**: `requestPermission()` is strictly gated behind direct user taps (e.g. "Connect Health Connect" in `StepsRAGWidget` or `PermissionsAndAlertsCard`).
  - **Two-Denial Lockout & Settings Fallback**: Android 14+ suppresses permission dialogs after 2 user dismissals/denials. The UI must provide a direct fallback button invoking `openHealthConnectSettings()` (or `Linking.openSettings()`).
  - **Biometric Lock Shielding**: Before launching native Health Connect permission sheets or opening OS settings, always call `setIsIntentionalBackground(true)` to prevent the root biometric lock modal from capturing the return transition.
  - **Deduplicated Step Aggregation**: Prefer Health Connect's `aggregateRecord` (`COUNT_TOTAL` / `ACTIVE_CALORIES_TOTAL.inKilocalories`) over manually summing `readRecords` to avoid multi-device double counting.
- **EAS Build & Native Manifest Baking:**
  - Because `android/` is managed via Continuous Native Generation (CNG), permission and plugin changes in `app.json` require a native EAS build (`npx eas-cli build --profile <preview|development> --platform android`) before testing on physical devices. Native manifest changes are not applied via Metro reload or OTA updates.

- **Telemetry, Gamification & Automation:**
  - **Account Numbers**: Auto-generated via database sequence & trigger `set_account_number()` into format `'MS-04928'`.
  - **Single-Use Trainer Invites**: Generated by trainer on web with `crypto.randomUUID()`, stored in `public.trainer_invites` with status tracking (`'active'`, `'used'`, `'expired'`, `'revoked'`). Active links can be manually revoked by the trainer.
  - **Server-Verified Achievements**: Clients cannot arbitrarily grant themselves badges. Milestones are validated server-side by database trigger or Edge Function.
  - **Weekly Client Summaries**: Weekly analytics cron job executes Edge Function `generate-roster-summary`, aggregating client adherence trends, RAG distributions, and macro deviations to populate `public.ai_roster_summaries` for coaches.
- **Support Hub & Automated Triage:**
  - **Ideas Hub Deduplication**: `ideas-hub` Edge function processes new feature submissions, computes embedding or similarity against existing ideas using `gemini-3.8-flash`, and assigns `dedup_group_id` if similarity exceeds 85%, preventing duplicated requests and merging vote counts.
  - **Support Tickets Automated Triage**: Incoming tickets receive instant automated triage diagnostic notes, flagging status as `'ai_resolved'` (Automated Triage) or `'human_needed'` (Specialist Review) with an expandable accordion detail view.

## 🚀 Onboarding, Auth State & Biometrics Policy
- **The Onboarding Gate (Derived State):**
  - `onboarding_completed` is strictly a **derived state** and NOT a database column in `public.profiles`.
  - Client onboarding completeness is strictly derived from the presence of non-null metrics: `height IS NOT NULL`, `weight IS NOT NULL`, and `goals` array being non-empty. Never attempt to query or update an `onboarding_completed` column on `public.profiles`.
- **Trainer-Managed Flow (Macro Bypass):**
  - If a client has an assigned coach (`profile.trainer_id IS NOT NULL`), the onboarding flow must **bypass all macro-collection inputs** (calories, protein, carbs, fats, meals per day, and dietary preferences).
  - Target macros for trainer-linked athletes are managed exclusively by the assigned coach.
- **App Lock Policy (Binary Opt-In with OS Device PIN Fallback):**
  - App Lock is strictly **opt-in** (`@app_prefs_biometrics_enabled === 'true'`) and must never be assumed enabled by default.
  - **ON:** Locks on app resume (unless `getIsIntentionalBackground()` or `isPickerSuppressed` is true) and authenticates via Biometrics with automatic OS Device PIN fallback (`disableDeviceFallback: false`).
  - **OFF:** Disables App Lock completely—app opens immediately without a lock screen or modal flash.

## 🥗 Food Logging UX & Live State Synchronization Standards
- **Dynamic FatSecret Serving Sizes:**
  - Hardcoded "100g" steppers are strictly prohibited.
  - The Food Logging portion selector must dynamically parse and map over FatSecret's `servings.serving` array (or single serving object), presenting a sleek horizontal scroll selector of specific serving units (e.g., "1 cup", "1 container", "100g").
  - Users select the serving unit and adjust a numeric "Quantity" stepper/input.
  - All displayed macros (Calories, Protein, Carbs, Fats) must dynamically update based on `Quantity * Selected Serving Macros`.
  - The calculated database payload must save the corresponding total serving size in grams/units (`serving_size: Math.round(metricAmount * quantity)`).
- **Persistent Food Logging Flow (No Redirects):**
  - Logging a food item MUST NOT execute navigation redirects (such as `router.back()` or `router.push('/')`).
  - Users must remain on the Log Food screen so they can rapidly log sequential ingredients (essential for meal prep and multi-item meals).
  - A successful log closes the bottom sheet, triggers `Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)`, displays a brief success toast, clears the search input/results, and refetches today's logs in the background.
- **Stale State Prevention & Tab Synchronization (`useFocusEffect`):**
  - Daily log fetching (`public.daily_logs`) on the Log Food tab and the Recent Meals Widget on the Command Center tab MUST be wired into Expo Router's `useFocusEffect`.
  - Every time the user focuses or returns to these tabs, the app automatically triggers a background query for today's logs to ensure macro progress meters and recent meals reflect the latest state without requiring manual refresh.
- **Auto-Clear Search on Blur:**
  - Inside the Log Food `useFocusEffect`, a cleanup return function must reset `searchQuery` to `""` and clear `searchResults` to `[]` whenever the user unfocuses or navigates away.
- **Global Scroll-to-Top:**
  - All primary tabs (Home, Profile, Log Food) must implement React Navigation's `useScrollToTop(ref)` hook with `useRef<React.ElementRef<typeof ScrollView>>(null)` attached to their root scroll layouts.
  - In addition, screen focus transitions should snap the scroll offset to `{ y: 0, animated: false }`.
- **Fixed 'MS-' Prefix on Invite Code Inputs:**
  - All invite codes adhere strictly to the `MS-XXXXXXXX` format (supporting 5 to 12 alphanumeric characters).
  - Input fields for coach linkage (e.g. `app/account-security.tsx`) must visually lock the `MS-` prefix inside a fixed container badge on the left side of the input.
  - The text input accepts the alphanumeric suffix with `maxLength={12}`.
  - The final RPC payload to `consume_trainer_invite` must automatically concatenate `` `MS-${cleanSuffix}` ``.

## 🚫 Strict Copywriting & UI Icon Guardrails ("Benefit Over Technology")
- **Permanently Forbidden Terms in User-Facing UI:** The terms `"AI"`, `"OCR"`, `"Gemini"`, and `"Supabase"` are strictly forbidden in all user-facing copy, headers, badges, feature lists, loading states, and subtext. Exposing backend technical plumbing or models to the user is strictly prohibited.
- **Forbidden UI Icons:** Sparkle (`✨`, `stars`, `sparkles`, `auto-fix`) and robot (`🤖`, `robot`, `hardware-chip`) icons are strictly banned in user-facing UI. Replace them with standard, clinical utility icons (e.g., lightning bolt `⚡`, checkmark `✅`, shield `🛡️`, document `📄`, scan `🔍`).
- **Standardized Terminology Translations:**
  - *"KineticLab AI / MacroStack AI"* ➔ **"MacroStack"**
  - *"AI PT Coach Chat Assistant"* ➔ **"Intelligent Coach Chat"**
  - *"AI Diet & Macro Checker"* ➔ **"Smart Diet & Macro Checker"**
  - *"Priority AI Query Engine"* ➔ **"Unlimited Processing Quota"**
  - *"OCR / Recipe OCR"* ➔ **"Smart Recipe Scanner / Document Import"**
  - *"Gemini / AI Model"* ➔ **"Smart Engine / System"**

## 🗄️ Strict Manual Database Rule (Non-Negotiable)
- Never execute supabase db push, supabase migration up, or direct remote DB writes. Always output reviewable SQL for manual execution in the Supabase SQL Editor; DATABASE_SCHEMA.md is context documentation only.

