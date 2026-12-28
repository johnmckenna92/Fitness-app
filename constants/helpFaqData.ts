export type FaqCategory =
  | "Getting Started"
  | "Logging & Recipes"
  | "Coaches & Sharing"
  | "Health Sync & Privacy"
  | "Billing & Account";

export interface FaqEntry {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
  keywords: string[];
}

export const FAQ_CATEGORIES: FaqCategory[] = [
  "Getting Started",
  "Logging & Recipes",
  "Coaches & Sharing",
  "Health Sync & Privacy",
  "Billing & Account",
];

export const HELP_FAQ_ITEMS: FaqEntry[] = [
  {
    id: "log-food-barcode",
    category: "Getting Started",
    question: "How do I log meals or scan barcodes?",
    answer:
      "Tap the centre '+' button in the bottom bar to search the UK food database and supermarket foods, or tap the barcode icon to scan packaging. You can also tap 'Log Meal' on any recipe detail page to log servings directly.",
    keywords: ["log", "food", "meal", "barcode", "scan", "cofid", "search"],
  },
  {
    id: "edit-move-meals",
    category: "Getting Started",
    question: "Can I edit or move logged meals?",
    answer:
      "Yes. Tap any logged food or recipe in Meal Breakdown on your Command Centre or in the Add Food diary to adjust its portion size or move it between your daily meal slots.",
    keywords: ["edit", "move", "portion", "diary", "breakdown", "slot"],
  },
  {
    id: "inline-units",
    category: "Getting Started",
    question: "How do I switch between kg, stone, lbs, cm, and ft?",
    answer:
      "Use the inline unit pills (kg | lbs | st for weight, cm | ft for height) inside Personal Details and Quick Weight Log. Values convert live while staying standardised in metric.",
    keywords: ["kg", "stone", "st", "lbs", "cm", "ft", "units", "weight", "height"],
  },
  {
    id: "meal-slots",
    category: "Logging & Recipes",
    question: "How do I customise my daily Meal Slots?",
    answer:
      "Open Profile -> Meal Slots to add, rename, or remove up to 8 daily meal slots and set percentage macro targets with Auto-balance 100%.",
    keywords: ["meal slots", "breakfast", "lunch", "dinner", "snacks", "macro", "split"],
  },
  {
    id: "recipe-swipes",
    category: "Logging & Recipes",
    question: "How do Discover and the Taste Check-In work?",
    answer:
      "Browse the UK recipe catalogue in Recipes -> Discover and complete weekly 5-card Taste Check-Ins from your notifications. Your Taste Engine learns your flavour and macro preferences while automatically filtering out your saved allergens and exclusions.",
    keywords: ["discover", "taste", "check-in", "recipes", "allergen", "exclusion"],
  },
  {
    id: "import-save-recipes",
    category: "Logging & Recipes",
    question: "How do I create, scan, or save recipes offline?",
    answer:
      "Use Create Recipe (manual entry or voice dictation) or Smart Recipe Scanner to turn nutrition labels, handwritten notes, or meal summaries into private recipes. Any bookmarked or custom recipe is available offline in the Saved tab.",
    keywords: ["create", "voice", "scanner", "bookmark", "saved", "offline", "recipe"],
  },
  {
    id: "shopping-list",
    category: "Logging & Recipes",
    question: "How does the Smart Shopping List work?",
    answer:
      "Add recipes via 'Add to List' to group ingredients by UK supermarket aisle. Tap 'Optimise to Supermarket Packs' to combine items into standard pack sizes while keeping ticked progress.",
    keywords: ["shopping", "list", "supermarket", "aisle", "packs", "optimise"],
  },
  {
    id: "dynamic-activity",
    category: "Coaches & Sharing",
    question: "How does Dynamic Activity adjust my calories?",
    answer:
      "Dynamic Activity averages your completed past 7 days of steps (never penalising mid-day) and gently scales daily calories and carbs within a ±300 kcal cap.",
    keywords: ["dynamic activity", "steps", "calories", "carbs", "adaptive"],
  },
  {
    id: "trainer-link",
    category: "Coaches & Sharing",
    question: "How do I link with a Personal Trainer?",
    answer:
      "Enter your coach's single-use invite code in Profile -> My Coach. Linked clients receive coach-managed targets, coach recipe lists, and access to their coach's Coach Hub. You can unlink anytime in My Coach.",
    keywords: ["trainer", "coach", "invite", "code", "unlink", "curated"],
  },
  {
    id: "coach-hub",
    category: "Coaches & Sharing",
    question: "Where do I find Coach Hub contact details and documents?",
    answer:
      "Open Coach Hub from your Command Centre or Profile to view your coach's shared contact details, check-in schedule, and training or nutrition documents.",
    keywords: ["coach hub", "documents", "pdf", "contact", "email", "phone"],
  },
  {
    id: "progress-photos",
    category: "Health Sync & Privacy",
    question: "How are my Progress Photos kept private?",
    answer:
      "MacroStack strips EXIF location metadata on-device before upload, stores photos in private storage, and defaults every photo to Private — Just Me. Coach sharing and testimonial export are separate, revocable opt-in toggles.",
    keywords: ["photos", "progress", "exif", "privacy", "share", "testimonial"],
  },
  {
    id: "health-sync",
    category: "Health Sync & Privacy",
    question: "Where are my Health Connect or Apple Health records stored?",
    answer:
      "Raw Health Connect and Apple Health records stay strictly on your device in local storage and are cleared on sign-out. Optional Coach Activity Summary sharing is off by default and revocable anytime.",
    keywords: ["health", "health connect", "apple health", "sync", "sqlite", "gdpr"],
  },
  {
    id: "biometric-lock",
    category: "Health Sync & Privacy",
    question: "How does Biometric Unlock protect my account?",
    answer:
      "When enabled in Account & Security, Biometric Unlock requires Face ID, Fingerprint, or your Device PIN when reopening MacroStack after inactivity. Biometric checks stay strictly on-device.",
    keywords: ["biometric", "face id", "fingerprint", "pin", "lock", "security"],
  },
  {
    id: "billing-account",
    category: "Billing & Account",
    question: "How do I manage my subscription or delete my account?",
    answer:
      "For Android mobile Pro subscriptions, open Google Play Store -> Subscriptions to manage or cancel anytime. For general support or web-managed accounts, visit macrostack.co.uk. You can schedule account deletion (with a 30-day grace period) anytime in Account & Security.",
    keywords: ["billing", "subscription", "google play", "cancel", "refund", "delete", "account"],
  },
];

const BILLING_OR_ACCOUNT_REGEX =
  /\b(billing|refunds?|invoices?|cancel|cancellations?|subscriptions?|charged?|payment|stripe|receipt|play\s*store\s*billing|account\s*access|delete\s*account|password\s*reset|login\s*issue)\b/i;

export const BILLING_REFUSAL_MESSAGE =
  "I can only help with how to use MacroStack. For mobile Pro subscriptions on Android, open Google Play Store -> Subscriptions. For general support or web-managed accounts, please visit macrostack.co.uk.";

export function isBillingOrAccountEnquiry(query: string): boolean {
  return BILLING_OR_ACCOUNT_REGEX.test(query.trim());
}
