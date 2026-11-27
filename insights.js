// Rule-based "AI" analytics: turns listing history into predictions and recommendations.
// Pure functions (no database calls) so they are easy to test and explain.

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Summary numbers for any list of listings
function summarize(listings) {
  const s = { total: listings.length, available: 0, claimed: 0, expired: 0, savedQty: 0, wastedQty: 0 };
  listings.forEach((l) => {
    s[l.status] += 1;
    if (l.status === "claimed") s.savedQty += l.quantity;
    if (l.status === "expired") s.wastedQty += l.quantity;
  });
  s.claimRate = s.total ? Math.round((s.claimed / s.total) * 100) : 0;
  return s;
}

// Per-category prediction for a provider: how much surplus to expect and how much to cut.
function predictByCategory(listings) {
  const groups = {};
  listings.forEach((l) => {
    groups[l.category] = groups[l.category] || [];
    groups[l.category].push(l);
  });

  return Object.entries(groups).map(([category, items]) => {
    const totalQty = items.reduce((sum, l) => sum + l.quantity, 0);
    const wastedQty = items.filter((l) => l.status === "expired").reduce((sum, l) => sum + l.quantity, 0);
    const avgSurplus = Math.round(totalQty / items.length);
    const wasteRate = totalQty ? Math.round((wastedQty / totalQty) * 100) : 0;

    // Busiest weekday for surplus in this category
    const byDay = {};
    items.forEach((l) => {
      const d = new Date(l.createdAt || l.pickupWindowStart).getDay();
      byDay[d] = (byDay[d] || 0) + l.quantity;
    });
    const topDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];

    return {
      category,
      listings: items.length,
      avgSurplus,                                   // expected surplus per listing
      wasteRate,                                    // % of surplus nobody claimed
      topDay: topDay ? DAYS[topDay[0]] : null,
      // Recommendation: prepare less by the share that tends to go to waste
      suggestedCut: Math.round((avgSurplus * wasteRate) / 100),
    };
  }).sort((a, b) => b.wasteRate - a.wasteRate);
}

// Plain-English recommendations built from the predictions
function buildRecommendations(predictions) {
  if (!predictions.length) return ["Log a few surplus listings so FoodPrint can start predicting demand."];
  return predictions.map((p) => {
    const unit = p.category.replace("_", " ");
    if (p.wasteRate >= 30) {
      return `High waste for ${unit} (${p.wasteRate}% unclaimed). Prepare about ${p.suggestedCut} fewer units per batch.`;
    }
    if (p.wasteRate > 0) {
      return `${unit}: ${p.wasteRate}% went unclaimed. Small trim of about ${p.suggestedCut} units is enough.`;
    }
    return `${unit}: everything was claimed. Current quantities (about ${p.avgSurplus} per listing) look right.`;
  });
}

// What the assistant knows about the app itself (also given to the LLM)
const APP_KNOWLEDGE =
  "FoodPrint is a full-stack web platform (React frontend, Node/Express API, MongoDB) that connects restaurants, hostels and canteens " +
  "that have surplus food with NGOs and students who can use it. Providers list food with a pickup window; NGOs and students browse, " +
  "filter and claim it; unclaimed food expires and counts as waste. Roles: provider, NGO, student, admin. " +
  "It has an analytics dashboard (food saved, claim rate, expired) and an AI assistant that predicts waste per food category " +
  "and suggests how much less to prepare. Built by Sanya Sachdeva, Shaik Aamir Moin and Samarjit Singh (Dept. of CSE AI & ML, " +
  "Ramaiah Institute of Technology) under Mr. John Subhash. UNEP reports about 1.05 billion tonnes of food wasted worldwide in 2022.";

const CATEGORY_WORDS = {
  cooked_meal: /\b(cooked|meal|meals|rice|curry)\b/, bakery: /\b(bakery|bread|pastry|pastries|cake)\b/,
  produce: /\b(produce|fruit|fruits|vegetable|vegetables|veg)\b/, packaged: /\b(packaged|sandwich|sandwiches|packets?)\b/,
};

// Used when no LLM key is configured (or the LLM call fails). Intent-based, so different questions get different answers.
function ruleBasedReply(message, ctx) {
  const m = message.toLowerCase().replace(/[\u2019`]/g, "'").trim();
  const has = (re) => re.test(m);
  const s = ctx.summary, role = ctx.role;
  const personal = has(/\b(my|mine|i have|do i|we|our)\b/);

  // ---- conversation ----
  if (has(/^(hi|hello|hey|hii|good (morning|afternoon|evening))\b/)) {
    return "Hi! I'm the FoodPrint assistant. Ask me what FoodPrint is, how to " + (role === "provider" ? "list surplus food" : "claim food") +
      ", how the AI works, or about your data (waste, food saved" + (role === "provider" ? ", how much to prepare" : ", what's available") + ").";
  }
  if (has(/\b(thanks|thank you|thx)\b/)) return "You're welcome! Ask me anything else about FoodPrint or your data.";
  if (has(/(who are you|what can you do|what can i ask|\bhelp\b|capabilit)/)) {
    return "I'm the FoodPrint assistant. I can explain the platform and how to use it, explain how the AI predictions work, and answer questions about your own data: waste, food saved, claim rate, " +
      (role === "provider" ? "and how much to prepare." : "and what food is available now.");
  }

  // ---- about the app ----
  if (has(/(what|explain|about|describe|tell).*(foodprint|food print|this (app|project|platform|website|system))/) || has(/^(foodprint|food print)\??$/)) return APP_KNOWLEDGE.split(" It has")[0] + ".";
  if (has(/\b(who (made|built|created|developed)|developers?|team|guide|college)\b/)) {
    return "FoodPrint was built by Sanya Sachdeva, Shaik Aamir Moin and Samarjit Singh of the Dept. of CSE (AI & ML), Ramaiah Institute of Technology, under the guidance of Mr. John Subhash, for the course 24CIE554 Full Stack Development.";
  }
  if (has(/(waste rate|formula|\bai\b|predict|assistant|recommend)/) && has(/(how|work|calculat|explain|what)/) && !has(/how much/)) {
    return "The AI looks at each provider's listing history. For every food category it computes the waste rate (expired quantity divided by total surplus) and the average surplus, then suggests how much less to prepare (average surplus x waste rate). A language model (Gemini) can also answer free-form questions using that same data.";
  }
  if (has(/how.*(claim|collect|get (the )?food|pick ?up)/)) return "Open Browse Surplus, filter by category, and click 'Claim this' on an available listing. It then appears in My Claims, and you collect it during the pickup window.";
  if (has(/how.*(list|log|add|post|upload|publish|create).*(food|surplus|listing)/) || has(/(log|add|post) (surplus|food)/)) {
    return "Providers open 'Log Surplus Food', enter the food name, category, quantity and the pickup window, then publish. You can edit or delete it later from My Listings while it is still available.";
  }
  if (has(/\b(roles?|user types|who can use|permissions?)\b/)) {
    return "There are four roles. Providers (restaurants, canteens, hostels) create, edit and delete listings. NGOs and students browse and claim food. Admins manage users and roles.";
  }
  if (has(/\b(tech|stack|technolog\w*|built with|framework|react|mongo\w*|node|express|database|jwt)\b/)) {
    return "FoodPrint uses React for the frontend, Node.js with Express for the REST API, and MongoDB Atlas for the database. Login uses JWT tokens with bcrypt-hashed passwords, and the AI uses rule-based analysis plus the Gemini API.";
  }
  if (has(/(notification|future|next phase|upcoming|planned|roadmap)/)) return "Planned next: real-time notifications to nearby NGOs and students, location-based matching on a map, a trained demand-forecasting model, and cloud deployment.";
  if (has(/(food waste|wastage|waste problem|why.*waste)/) && !personal) {
    return "Worldwide about 1.05 billion tonnes of food was wasted in 2022, roughly 19% of the food available to consumers (UNEP Food Waste Index 2024). FoodPrint tackles this by redirecting surplus food before it spoils.";
  }
  if (has(/how.*(work|start|begin|use)/)) return "A provider lists surplus food with a pickup window. NGOs and students see it, claim it, and collect it. If nobody claims it in time it expires and counts as waste. The dashboard and AI then show what was saved and how to waste less.";

  // ---- the user's own data ----
  if (s.total === 0 && !ctx.available) return "There is no data yet. Log a few listings and I can analyse waste and give recommendations.";
  for (const [cat, re] of Object.entries(CATEGORY_WORDS)) {
    if (has(re)) {
      const p = (ctx.predictions || []).find((x) => x.category === cat);
      const label = cat.replace("_", " ");
      return p ? `${label}: ${p.listings} listings, about ${p.avgSurplus} units surplus each, ${p.wasteRate}% unclaimed.` + (p.suggestedCut ? ` Suggested: prepare about ${p.suggestedCut} fewer.` : " Nothing to cut.")
               : `I have no ${label} data yet.`;
    }
  }
  if (has(/(waste|expire|unclaimed|wasted)/)) {
    return `${s.expired} of ${s.total} listings expired unclaimed (${s.wastedQty} units wasted). ` + (ctx.recommendations[0] || "");
  }
  if (has(/(prepare|cook|how much|quantity|reduce|cut|less|suggest|advice|tip|improve)/)) return (ctx.recommendations || []).join(" ") || "Log more listings so I can recommend quantities.";
  if (has(/(saved|impact|claimed|success|claim rate|rate)/)) return `${s.claimed} listings were claimed, saving ${s.savedQty} units. The claim rate is ${s.claimRate}%.`;
  if (has(/(available|now|right now|find|browse|today|open)/) && ctx.available) {
    return ctx.available.length
      ? "Available now: " + ctx.available.map((l) => `${l.foodName} (${l.quantity} ${l.unit}, ${l.provider})`).join("; ")
      : "Nothing is available right now. Check back soon.";
  }
  if (has(/(overview|summary|stats|status|how many|total|numbers)/)) {
    return `Overview: ${s.total} listings, ${s.available} available, ${s.claimed} claimed (${s.claimRate}%), ${s.expired} expired.`;
  }

  return "I'm not sure about that one. I can explain what FoodPrint is, how to " + (role === "provider" ? "list" : "claim") +
    " food, how the AI works, or answer questions about your data like waste, food saved" + (role === "provider" ? " and how much to prepare." : " and what's available.");
}

module.exports = { summarize, predictByCategory, buildRecommendations, ruleBasedReply, APP_KNOWLEDGE };
