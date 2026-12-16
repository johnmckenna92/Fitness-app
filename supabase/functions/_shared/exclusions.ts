export const RESTRICTION_FORBIDDEN_TERMS: Record<string, string[]> = {
  vegetarian: [
    "chicken", "beef", "pork", "bacon", "turkey", "lamb", "veal", "steak",
    "ham", "fish", "salmon", "tuna", "shrimp", "prawn", "crab", "gelatin", "lard",
    "cod", "haddock", "mackerel", "anchovy", "sardine",
  ],
  vegan: [
    "chicken", "beef", "pork", "bacon", "turkey", "lamb", "veal", "steak",
    "ham", "fish", "salmon", "tuna", "shrimp", "prawn", "crab", "egg", "eggs",
    "milk", "cheese", "butter", "yogurt", "yoghurt", "whey", "honey", "cream",
    "dairy", "gelatin", "lard", "halloumi", "feta", "mozzarella", "cheddar",
    "parmesan", "ghee", "skyr", "mayo", "mayonnaise",
  ],
  pescatarian: [
    "chicken", "beef", "pork", "bacon", "turkey", "lamb", "veal", "steak", "ham", "lard",
  ],
  halal: [
    "pork", "bacon", "ham", "lard", "swine", "prosciutto", "pancetta", "pepperoni", "alcohol", "wine", "beer",
  ],
  kosher: [
    "pork", "bacon", "ham", "lard", "swine", "shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel", "oyster", "scallop",
  ],
  "dairy-free": [
    "milk", "cheese", "butter", "yogurt", "yoghurt", "cream", "whey", "casein",
    "lactose", "halloumi", "feta", "mozzarella", "cheddar", "parmesan", "ricotta",
    "paneer", "ghee", "skyr", "kefir", "mascarpone", "creme fraiche", "buttermilk",
  ],
  "gluten-free": [
    "flour", "wheat", "bread", "pasta", "barley", "rye", "couscous", "soy sauce",
    "sourdough", "wrap", "tortilla", "noodles", "pitta", "pita", "ciabatta",
    "brioche", "bagel", "crouton", "breadcrumb", "panko", "seitan", "orzo",
    "bulgur", "spelt", "semolina", "oats", "oat",
  ],
  "nut-free": [
    "peanut", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut",
    "macadamia", "brazil nut", "pine nut", "chestnut", "praline", "marzipan",
    "satay", "nut butter", "almond milk",
  ],
  "egg-free": [
    "egg", "eggs", "mayonnaise", "mayo", "aioli", "meringue", "omelette",
    "frittata", "quiche",
  ],
  "fish & shellfish-free": [
    "fish", "salmon", "tuna", "cod", "haddock", "mackerel", "sardine", "anchovy",
    "trout", "sea bass", "seabass", "pollock", "plaice", "halibut", "hake",
    "shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel",
    "oyster", "scallop", "squid", "calamari", "octopus", "crayfish",
    "langoustine", "fish sauce", "worcestershire",
  ],
  "shellfish-free": [
    "shellfish", "shrimp", "prawn", "crab", "lobster", "clam", "mussel", "oyster", "scallop",
  ],
  "soy-free": [
    "soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "teriyaki", "soy sauce",
  ],
};

export const EXCLUSION_SYNONYMS: Record<string, string[]> = {
  oat: ["oat", "oats", "oatmeal", "porridge", "granola", "muesli", "flapjack"],
  oats: ["oat", "oats", "oatmeal", "porridge", "granola", "muesli", "flapjack"],
  porridge: ["porridge", "oat", "oats", "oatmeal"],
  almond: ["almond", "almonds", "marzipan", "frangipane", "almond milk", "almond butter"],
  almonds: ["almond", "almonds", "marzipan", "frangipane", "almond milk", "almond butter"],
  peanut: ["peanut", "peanuts", "peanut butter", "satay", "groundnut"],
  peanuts: ["peanut", "peanuts", "peanut butter", "satay", "groundnut"],
  nut: ["nut", "nuts", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "peanut", "marzipan", "praline"],
  nuts: ["nut", "nuts", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "peanut", "marzipan", "praline"],
  dairy: ["milk", "cheese", "butter", "yogurt", "yoghurt", "cream", "whey", "casein", "lactose", "halloumi", "feta", "mozzarella", "cheddar", "parmesan", "ghee", "skyr"],
  milk: ["milk", "cream", "butter", "cheese", "yogurt", "yoghurt", "whey", "casein"],
  egg: ["egg", "eggs", "mayonnaise", "mayo", "aioli", "meringue", "omelette", "frittata"],
  eggs: ["egg", "eggs", "mayonnaise", "mayo", "aioli", "meringue", "omelette", "frittata"],
  soy: ["soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "teriyaki"],
  soya: ["soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "teriyaki"],
  gluten: ["wheat", "flour", "bread", "pasta", "barley", "rye", "couscous", "noodles", "wrap", "tortilla", "pitta", "pita", "seitan", "orzo", "spelt"],
  wheat: ["wheat", "flour", "bread", "pasta", "couscous", "noodles", "seitan", "semolina", "spelt"],
  shellfish: ["shellfish", "shrimp", "prawn", "prawns", "crab", "lobster", "clam", "mussel", "oyster", "scallop", "squid", "calamari"],
  prawn: ["prawn", "prawns", "shrimp", "shellfish"],
  prawns: ["prawn", "prawns", "shrimp", "shellfish"],
  sesame: ["sesame", "tahini"],
};


function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripTermFreeLabel(text: string, term: string): string {
  const escaped = escapeRegExp(term);
  return text
    .replace(new RegExp(`\\b${escaped}\\s*-\\s*free\\b`, "gi"), " ")
    .replace(new RegExp(`\\b${escaped}\\s+free\\b`, "gi"), " ");
}

export function expandTermVariants(rawTerm: string): string[] {
  const base = rawTerm.toLowerCase().trim();
  if (!base) return [];

  const variants = new Set<string>([base]);
  const addStem = (w: string) => {
    if (w.length < 3) return;
    variants.add(w);
    if (w.endsWith("ies") && w.length > 4) {
      variants.add(w.slice(0, -3) + "y");
    } else if (w.endsWith("es") && w.length > 4) {
      variants.add(w.slice(0, -2));
    } else if (w.endsWith("s") && w.length > 3) {
      variants.add(w.slice(0, -1));
    } else {
      variants.add(`${w}s`);
    }
  };

  addStem(base);

  for (const v of Array.from(variants)) {
    const syns = EXCLUSION_SYNONYMS[v];
    if (syns) {
      for (const s of syns) {
        addStem(s);
      }
    }
  }

  return Array.from(variants).filter(Boolean);
}

function extractTokens(val: unknown): string[] {
  if (typeof val === "string") {
    return val
      .toLowerCase()
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(val)) {
    return val.map((s) => String(s).toLowerCase().trim()).filter(Boolean);
  }
  return [];
}

export function passesServerDietaryFilter(
  recipe: {
    title?: string | null;
    name?: string | null;
    allergens?: unknown;
    ingredients?: unknown;
  },
  dietaryPreferences?: unknown,
  hardExclusions?: unknown
): boolean {
  const prefTokens = Array.from(new Set(extractTokens(dietaryPreferences)));
  const exclTokens = Array.from(new Set(extractTokens(hardExclusions)));
  if (prefTokens.length === 0 && exclTokens.length === 0) return true;

  const recipeAllergens = Array.isArray(recipe.allergens)
    ? recipe.allergens.map((a) => String(a).toLowerCase().trim()).filter(Boolean)
    : [];
  const recipeIngs = Array.isArray(recipe.ingredients)
    ? recipe.ingredients.map((i) => String(i).toLowerCase().trim()).filter(Boolean)
    : [];
  const recipeTitle = String(recipe.title || recipe.name || "").toLowerCase();

  const matchesSingleTerm = (term: string): boolean => {
    const t = term.toLowerCase().trim();
    if (!t) return false;
    if (recipeAllergens.some((a) => a.includes(t) || t.includes(a))) return true;
    if (recipeIngs.some((ing) => ing.includes(t))) return true;
    const cleanedTitle = stripTermFreeLabel(recipeTitle, t);
    if (cleanedTitle.includes(t)) return true;
    return false;
  };

  const matchesTermOrVariants = (rawTerm: string): boolean => {
    const variants = expandTermVariants(rawTerm);
    return variants.some(matchesSingleTerm);
  };

  for (const token of prefTokens) {
    const exactList = RESTRICTION_FORBIDDEN_TERMS[token];
    if (exactList) {
      if (exactList.some(matchesSingleTerm)) return false;
      continue;
    }

    let matchedKnownKey = false;
    for (const [key, forbiddenList] of Object.entries(RESTRICTION_FORBIDDEN_TERMS)) {
      if (token.includes(key)) {
        matchedKnownKey = true;
        if (forbiddenList.some(matchesSingleTerm)) return false;
      }
    }
    if (!matchedKnownKey && matchesTermOrVariants(token)) {
      return false;
    }
  }

  for (const excl of exclTokens) {
    if (matchesTermOrVariants(excl)) return false;
  }

  return true;
}
