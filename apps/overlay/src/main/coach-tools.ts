// Tools the AI coach (the player's own claude) may call: served by mcp.ts, run by the overlay's main process (coach.ts)
// so trade searches share its rate limiter and hourly cap with the price check and the market check.

export interface CoachTool { name: string; description: string; inputSchema: Record<string, unknown> }

const targetSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Short name of the target item.' },
    mods: {
      type: 'array', minItems: 1,
      items: {
        type: 'object',
        properties: {
          match: { type: 'string', description: 'Words from exactly one modifier ladder label of mod_tiers ("maximum life", "fire resistance").' },
          maxTier: { type: 'integer', minimum: 1, description: 'Worst tier accepted (1: only the best). Default 2.' },
        },
        required: ['match'],
      },
    },
    need: { type: 'integer', minimum: 1, description: 'Any N of the mods (default: all of them).' },
  },
  required: ['mods'],
};

export const COACH_TOOLS: CoachTool[] = [
  {
    name: 'price_item',
    description: 'Price the attached item (the one the player copied) on the official PoE2 trade site with the overlay\'s own price check filters: listings found, the price estimate, the verdict and the cheapest comparable listings with their modifiers. Uses one trade search.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'trade_search',
    description: 'Search the official PoE2 trade site: instant-buyout listings, cheapest first, with their modifiers. Stats are item text lines as the game writes them, the number being the minimum ("+100 to maximum Life", "30% increased Attack Speed", "+3 to Level of all Projectile Skills"). "count": at least that many of the stats (any of them), else all of them. Each call uses one trade search of a quota shared with the player\'s own trade tabs: search only what the answer needs, 5 per answer at most.',
    inputSchema: {
      type: 'object',
      properties: {
        itemClass: { type: 'string', description: 'Item class as the game copies it ("Rings", "Body Armours", "Spears"). Default: the attached item\'s class.' },
        base: { type: 'string', description: 'Exact base type ("Akoyan Spear"). Leave out for any base of the class.' },
        stats: {
          type: 'array',
          items: { type: 'object', properties: { text: { type: 'string' }, max: { type: 'number' } }, required: ['text'] },
        },
        count: { type: 'integer', minimum: 1 },
        rarity: { type: 'string', enum: ['nonunique', 'rare', 'magic', 'normal', 'unique'], description: 'Default: nonunique.' },
        corrupted: { type: 'boolean', description: 'Default: false (uncorrupted only).' },
        itemLevel: { type: 'integer', description: 'Minimum item level (crafting bases).' },
      },
      required: ['stats'],
    },
  },
  {
    name: 'mod_tiers',
    description: 'Modifier ladders the attached item\'s class can roll, from the game data: tiers with their required item level and lowest roll; desecrated-only and Bloodforged ladders flagged. Use it for tier questions and before plan_craft or set_target.',
    inputSchema: { type: 'object', properties: { filter: { type: 'string', description: 'Keep the ladders whose label holds these words ("life", "resistance").' } } },
  },
  {
    name: 'plan_craft',
    description: 'Plan crafting the attached item toward a target with Omenry\'s planner (every currency, omen, essence, desecration, fracture and fresh-base restart, at live prices): expected cost, typical and unlucky cost, chance within the player\'s budget, the next move and the likely path. Takes a few seconds.',
    inputSchema: targetSchema,
  },
  {
    name: 'set_target',
    description: 'Set the player\'s target item in the overlay: the panel then plans toward it. Only when the player asks for it.',
    inputSchema: targetSchema,
  },
];

export interface TargetArgs { name?: string; mods: { match: string; maxTier?: number }[]; need?: number }
