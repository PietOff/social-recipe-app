import { containsTerm, normalize } from './text';

/** Supermarket sections, in the order you usually walk past them. */
export const AISLES = ['produce', 'meat', 'dairy', 'bakery', 'pantry', 'spices', 'frozen', 'drinks', 'other'] as const;
export type Aisle = (typeof AISLES)[number];

/**
 * First match wins, so what would be misread by its main word comes first:
 * coconut milk is not dairy, garlic powder is not a vegetable.
 */
const RULES: Array<[Aisle, string[]]> = [
  ['dairy', ['salted butter']],
  ['bakery', ['burger bun', 'hamburgerbrood', 'burgerbroodje']],
  ['frozen', ['frozen', 'diepvries', 'bevroren', 'ice cream', 'ijsblokjes']],
  ['spices', ['powder', 'poeder', 'dried', 'gedroogd', 'gedroogde', 'flakes', 'vlokken', 'seasoning', 'kruidenmix', 'specerijen',
    'black pepper', 'white pepper', 'zwarte peper', 'witte peper', 'ground cumin', 'cumin', 'komijn', 'paprikapoeder', 'smoked paprika',
    'gerookte paprika', 'cayenne', 'curcuma', 'kurkuma', 'turmeric', 'cinnamon', 'kaneel', 'nutmeg', 'nootmuskaat', 'garam masala',
    'oregano', 'bay lea', 'laurier', 'kruidnagel', 'kardemom', 'cardamom', 'salt', 'zout', 'zeezout', 'sesame seed', 'sesamzaad', 'saffraan', 'saffron', 'vanille', 'vanilla']],
  ['pantry', ['coconut milk', 'kokosmelk', 'kokosroom', 'coconut cream', 'peanut butter', 'pindakaas', 'tomato paste', 'tomatenpuree',
    'tomato puree', 'passata', 'gezeefde tomat', 'crushed tomato', 'canned', 'tinned', 'blik', 'blikje', 'tomatenblokjes', 'diced tomato',
    'bouillon', 'stock', 'broth', 'fond', 'sauce', 'saus', 'ketjap', 'ketchup', 'mayo', 'mustard', 'mosterd', 'sriracha', 'sambal', 'gochujang',
    'pesto', 'vinegar', 'azijn', 'oil', 'olie', 'honey', 'honing', 'syrup', 'siroop', 'stroop', 'sugar', 'suiker', 'flour', 'bloem', 'cornstarch', 'maizena',
    'maiszetmeel', 'breadcrumb', 'paneermeel', 'panko', 'baking soda', 'yeast', 'gist', 'rice', 'rijst', 'pasta', 'spaghetti', 'penne',
    'macaroni', 'lasagn', 'tagliatelle', 'gnocchi', 'orzo', 'noodle', 'noedel', 'mienestjes', 'mie', 'couscous', 'quinoa', 'bulgur', 'oats', 'havermout',
    'lentil', 'linzen', 'chickpea', 'kikkererwt', 'kidney', 'black bean', 'zwarte bonen', 'witte bonen', 'olives', 'olijven', 'capers', 'kappertjes', 'augurk',
    'pickle', 'nuts', 'noten', 'walnoot', 'walnoten', 'walnut', 'almond', 'amandel', 'cashew', 'peanut', 'pinda', 'chips', 'chocola', 'cacao', 'cocoa', 'jam', 'protein', 'miso', 'tahin']],
  ['produce', ['butternut', 'eggplant', 'aubergine', 'sweet potato', 'zoete aardappel', 'peterselie', 'spring onion', 'bosui', 'lente ui', 'butter lettuce']],
  ['meat', ['chicken', 'kip', 'turkey', 'kalkoen', 'beef', 'rund', 'steak', 'biefstuk', 'entrecote', 'ribeye', 'gehakt', 'mince', 'ground meat', 'pork', 'varken',
    'bacon', 'spek', 'ham', 'sausage', 'worst', 'chorizo', 'pancetta', 'prosciutto', 'salami', 'lamb', 'lamsvlees', 'lamsrack', 'duck', 'eend', 'vlees', 'meat',
    'fish', 'vis', 'salmon', 'zalm', 'tuna', 'tonijn', 'cod', 'kabeljauw', 'shrimp', 'prawn', 'garnaal', 'garnalen', 'mossel', 'mussel', 'squid', 'inktvis',
    'tofu', 'tempeh', 'vegetarisch', 'anchov', 'ansjovis', 'ribs']],
  ['dairy', ['milk', 'melk', 'cream', 'room', 'creme', 'butter', 'boter', 'cheese', 'kaas', 'cheddar', 'mozzarella', 'parmesan', 'parmezaan', 'parmigiano',
    'pecorino', 'feta', 'ricotta', 'mascarpone', 'burrata', 'halloumi', 'gruyere', 'yogurt', 'yoghurt', 'kwark', 'skyr', 'egg', 'eggs', 'eigeel', 'ei', 'eieren', 'eidooier', 'eiwit']],
  ['bakery', ['bread', 'brood', 'broodje', 'broodjes', 'bun', 'buns', 'bagel', 'baguette', 'stokbrood', 'ciabatta', 'pita', 'naan', 'tortilla', 'wrap', 'croissant', 'brioche', 'muffin', 'toast']],
  ['drinks', ['wine', 'wijn', 'beer', 'bier', 'cola', 'coffee', 'koffie', 'espresso', 'juice', 'sinaasappelsap', 'vodka', 'rum']],
  ['produce', ['onion', 'ui', 'uien', 'sjalot', 'shallot', 'garlic', 'knoflook', 'tomat', 'tomaat', 'pepper', 'peper', 'paprika', 'chili', 'chilli', 'jalape',
    'mushroom', 'champignon', 'paddenstoel', 'carrot', 'wortel', 'spinach', 'spinazie', 'broccoli', 'bloemkool', 'cauliflower', 'courgette', 'zucchini',
    'cucumber', 'komkommer', 'lettuce', 'sla', 'ijsbergsla', 'rucola', 'arugula', 'corn', 'mais', 'beans', 'bonen', 'sperziebonen', 'erwt', 'peas', 'potato', 'aardappel', 'krieltjes',
    'pumpkin', 'pompoen', 'cabbage', 'kool', 'kale', 'pak choi', 'paksoi', 'bok choy', 'leek', 'prei', 'celery', 'selderij', 'bleekselderij', 'venkel', 'fennel', 'asperge',
    'asparagus', 'avocado', 'lemon', 'citroen', 'lime', 'limoen', 'orange', 'sinaasappel', 'apple', 'appel', 'banana', 'banaan', 'bananen', 'berry', 'berries', 'aardbei', 'strawberr', 'blueberr', 'bosbes',
    'mango', 'pineapple', 'ananas', 'ginger', 'gember', 'coriander', 'koriander', 'cilantro', 'parsley', 'basil', 'basilicum', 'mint', 'munt', 'dill', 'dille',
    'chives', 'bieslook', 'thyme', 'tijm', 'rosemary', 'rozemarijn', 'lemongrass', 'citroengras', 'taug', 'sprouts', 'radijs', 'radish', 'beet', 'biet', 'groente', 'vegetable', 'fruit', 'kruiden', 'herbs']],
  ['drinks', ['water']],
];

/** Dutch glues the noun to the end ("olijfolie", "geitenkaas"), where short
 *  words are not looked for. "mushroom" is why "room" needs a letter check. */
const ENDINGS: Array<[Aisle, RegExp]> = [
  ['pantry', /(olie|saus|rijst|noten)(?!\p{L})/u],
  ['dairy', /(kaas|[^h]room|melk)(?!\p{L})/u],
  ['meat', /(spek|filet|vis|vlees)(?!\p{L})/u],
  ['produce', /(kool|sla)(?!\p{L})/u],
];

/** "fijngehakte ui" is chopped onion, not minced meat. */
const CHOPPED = /(^|[^\p{L}])(?:fijn ?|grof ?)?gehakte(?!\p{L})/gu;
/** Plain pepper is a spice; "rode peper" and "bell pepper" are not. */
const PLAIN_PEPPER = /^(?:(?:freshly |versgemalen |gemalen )?(?:ground )?)(?:pepper|peper)$/;

/** The section an ingredient is in. Looks at the name only, not at "(…)" or
 *  what follows a comma ("chicken thighs, in olive oil"). */
export function aisleOf(item: string): Aisle {
  const name = normalize(item).replace(/\(.*?\)/g, ' ').split(/[,;]/)[0].replace(CHOPPED, ' ').trim();
  if (PLAIN_PEPPER.test(name)) return 'spices';
  for (const [aisle, terms] of RULES) {
    if (terms.some(term => containsTerm(name, term))) return aisle;
  }
  return ENDINGS.find(([, pattern]) => pattern.test(name))?.[0] ?? 'other';
}
