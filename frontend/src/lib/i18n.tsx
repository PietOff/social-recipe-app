'use client';

import React from 'react';
import { labelKey } from './labels';

/**
 * UI strings in English and Dutch.
 *
 * Recipes themselves are stored in English (the extractor is told to translate),
 * and labels keep their English value internally so filters, the PDF chapter
 * order and the recommender keep working on one canonical spelling. Only what
 * is shown is translated - see `labelText`.
 */

export type Lang = 'en' | 'nl';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const en = {
  // Header / navigation
  signIn: 'Sign In with Google',
  signingIn: 'Signing in...',
  user: 'User',
  newRecipe: '+ New Recipe',
  cookbookNav: '📚 Cookbook',
  whatToCook: '✨ What to cook',
  myCookbook: (n: number) => `My Cookbook (${n})`,
  exportCookbook: 'Export Cookbook',
  resetImportCache: 'Reset Import Cache',
  logOut: 'Log Out',
  switchLanguage: 'Nederlands',

  // Sync / cookbook errors
  pendingSyncWarning: (n: number) =>
    `${n} ${plural(n, 'recipe', 'recipes')} on this device ${plural(n, 'has', 'have')} not reached the cloud, ` +
    `so ${plural(n, 'it', 'they')} will not appear on your other devices.`,
  syncing: 'Syncing...',
  retrySync: 'Retry sync',
  signInToSync: 'Sign in to sync',
  errOfflineCache: 'Could not reach the database just now - showing your saved copy. Pull down to retry.',
  errEmptyButLocal: (n: number) =>
    `The database returned no recipes, but ${n} are saved on this device. ` +
    'Keeping them rather than clearing your cookbook - reload to try again.',
  errPermission: 'Database permission denied. Please verify your Firestore Security Rules allow read access.',
  errUnreachable: 'Could not reach the database. Showing cached data.',
  errSyncRemaining: (n: number, detail: string) =>
    `${n} ${plural(n, 'recipe', 'recipes')} could not be saved to the cloud${detail ? ` (${detail})` : ''}. ` +
    'They are on this device only.',
  errMigration: 'Some recipes from this device could not be uploaded. They are still saved locally.',
  errUnauthorizedDomain: (host: string) =>
    `Login failed: This domain (${host}) is not authorized in your Firebase Console. ` +
    'Please add it under Authentication > Settings > Authorized domains.',
  errSignInDisabled:
    'Login failed: Google Sign-in is not enabled. Please enable it in the Firebase Console under Authentication > Sign-in method.',
  errLogin: (msg: string) => `Login failed: ${msg}`,
  errLocalOnly: (title: string) =>
    `"${title}" saved on this device only - it could not reach the cloud, ` +
    'so it will not show up on your other devices yet.',
  recipeFallback: 'Recipe',
  errUnsupportedUrl: 'Please paste a link (https://...) to a video or a recipe page.',
  errSignInToShare: 'Sign in to share recipes.',
  errSuggest: 'Could not get a suggestion right now.',
  youtubeTip: '💡 Tip: Try using TikTok or Instagram links instead',
  viewOriginal: 'View original',
  confirmDelete: 'Are you sure you want to delete this recipe?',

  // Share toast
  copied: 'Copied!',
  copy: 'Copy',

  // Extract form
  urlPlaceholder: 'Paste a TikTok, Instagram, YouTube or recipe website link...',
  clearLink: 'Clear the link',
  clear: 'Clear',
  extracting: 'Extracting...',
  getRecipe: 'Get Recipe',
  modeMood: 'In the mood for',
  modePantry: 'What I have',
  pantryTitle: 'What can I make with…',
  pantryExplainer: 'Type what you have, separated by commas. Salt, pepper, oil and sugar are assumed.',
  pantryPlaceholder: 'e.g. chicken, rice, onion, coconut milk',
  pantryNothing: 'Nothing in your cookbook uses these yet.',
  pantryAll: '✅ You have everything',
  pantryHave: (n: number, total: number) => `You have ${n} of ${total}`,
  pantryMissing: 'Missing:',
  perServing: 'per serving',
  nutritionEstimate: (kcal: number, p: number, c: number, f: number) => `≈ ${kcal} kcal · ${p} g protein · ${c} g carbs · ${f} g fat`,
  nutritionAssumed: (n: number) => `estimate, assuming ${n} ${n === 1 ? 'serving' : 'servings'}`,
  nutritionNote: 'estimate',
  estimatingNutrition: 'Estimating nutrition...',
  cookingMode: 'Cooking mode',
  startCooking: '👩‍🍳 Start cooking',
  close: 'Close',
  stepOf: (n: number, total: number) => `Step ${n} of ${total}`,
  stepShort: (n: number) => `step ${n}`,
  previous: 'Back',
  next: 'Next',
  doneCooking: 'Done',
  startTimer: (label: string) => `Timer ${label}`,
  stopTimer: 'Stop timer',
  timerDone: 'Done!',
  allIngredients: 'Show all ingredients',
  ingredientsForStep: 'Only this step',
  translating: 'Translating recipe...',
  translateFailed: 'Could not translate this recipe right now; showing the original.',
  wakingServer: 'Starting server...',
  serverWakingHint: 'The server was asleep and is starting up. This can take up to a minute.',
  serverDownHint: 'The server is not responding right now. You can still try, or come back in a moment.',

  // Collection import
  collection: 'Collection',
  checkingRecipes: 'Checking which videos are recipes...',
  selectedOf: (n: number, total: number) => `${n} of ${total} selected`,
  all: 'All',
  none: 'None',
  video: (n: number) => `Video ${n}`,
  alreadySaved: 'already saved',
  noRecipeFound: 'no recipe found',
  importN: (n: number) => `Import ${n} ${plural(n, 'Recipe', 'Recipes')}`,
  unfinishedImport: 'Unfinished import',
  leftFromLastImport: (n: number) => `${n} ${plural(n, 'recipe', 'recipes')} left from your last import.`,
  resume: 'Resume',
  discard: 'Discard',
  importing: (done: number, total: number) => `Importing recipes... ${done}/${total}`,
  importComplete: 'Import complete',
  importPaused: 'Import paused',
  importStopped: 'Import stopped',
  stillQueued: (n: number) => ` ${n} ${plural(n, 'recipe is', 'recipes are')} still queued - press Resume to continue.`,
  savedCount: (n: number) => `${n} saved`,
  skippedCount: (n: number) => `${n} already had`,
  failedCount: (n: number) => `${n} failed`,
  starting: 'Starting...',
  keepTabOpen: 'Keep this tab open. Recipes appear in your cookbook as they finish.',
  showProblems: (n: number) => `Show ${n} ${plural(n, 'problem', 'problems')}`,
  cancelImport: 'Cancel import',
  dismiss: 'Dismiss',
  untitled: 'Untitled',
  reasonSkippedBefore: 'Skipped - no recipe was found in this video on a previous run',
  reasonNoIngredients: 'No ingredients could be extracted',
  reasonExtractionFailed: 'Extraction failed',
  reasonRepeatedErrors: 'Repeated temporary errors - the rest stayed in the queue.',

  // Recipe detail
  saveAsPdf: 'Save as PDF',
  shareRecipe: 'Share recipe',
  deleteRecipe: 'Delete Recipe',
  ingredients: 'Ingredients',
  instructions: 'Instructions',
  savedToCookbook: 'Saved to Cookbook!',
  saveToCookbook: 'Save to Cookbook',

  // Suggest
  feelingLike: '✨ What am I feeling like?',
  reset: 'Reset',
  suggestExplainer: (n: number) =>
    `Say what you feel like. Choose from the ${n} ${plural(n, 'recipe', 'recipes')} in your cookbook, or have a new one made.`,
  moodPlaceholder: "Anything else? e.g. 'nothing heavy, no oven, 20 minutes'",
  thinking: 'Thinking...',
  surpriseMe: 'Surprise me',
  suggest: 'Suggest',
  saveFirst: 'Save a few recipes first and this will have something to pick from.',
  considered: (n: number, total: number) => `Considered the ${n} most relevant of your ${total} recipes.`,
  nothingFits: 'Nothing in your cookbook really fits that. Try fewer chips, or different wording.',

  // Cookbook
  searchPlaceholder: "Search (try 'kip' or 'chicken')...",
  clearSearch: 'Clear the search',
  cancel: 'Cancel',
  select: 'Select',
  deselectAll: 'Deselect All',
  selectAll: 'Select All',
  nSelected: (n: number) => `${n} selected`,
  selectHint: 'Tap recipes, or hold one and drag',
  creatingLink: 'Creating link...',
  share: 'Share',
  recipeCount: (n: number) => `${n} ${plural(n, 'recipe', 'recipes')}`,
  loadingRecipes: 'Loading your recipes...',
  noMatch: 'No recipes match your filter.',
  noRecipesYet: 'No recipes saved yet. Extract one to get started!',
  // Servings
  servings: 'Servings',
  servingsCount: (n: string) => `${n} ${n === '1' ? 'serving' : 'servings'}`,
  scaleAmount: (n: string) => `Amount ×${n}`,
  fewer: 'Fewer',
  more: 'More',
  resetScale: 'Original',
  // Editing
  editRecipe: 'Edit recipe',
  fieldTitle: 'Title',
  fieldDescription: 'Description',
  fieldPrep: 'Prep time',
  fieldCook: 'Cooking time',
  fieldServings: 'Servings',
  fieldTags: 'Tags (comma-separated)',
  fieldAmount: 'Amount',
  fieldUnit: 'Unit',
  fieldItem: 'Ingredient',
  addIngredient: '+ Add ingredient',
  removeIngredient: 'Remove ingredient',
  fieldSteps: 'Steps (one per line)',
  saveChanges: 'Save changes',
  savingChanges: 'Saving...',
  errTitleRequired: 'Give the recipe a title.',
  errEditFailed: (title: string) =>
    `Changes to "${title}" could not be saved to the cloud. Check your connection and try again.`,
  // Shopping list
  shoppingList: 'Shopping list',
  shoppingButton: (n: number) => `🛒 Shopping list${n ? ` (${n})` : ''}`,
  addToShopping: '🛒 Add to shopping list',
  onShoppingList: '✓ On your shopping list',
  shoppingShort: 'Shopping',
  shoppingEmpty: 'Your shopping list is empty. Add a recipe from its page, or select several in your cookbook.',
  shoppingFrom: (n: number) => `From ${n} ${plural(n, 'recipe', 'recipes')}`,
  removeFromList: 'Remove',
  uncheckAll: 'Uncheck all',
  clearList: 'Clear list',
  confirmClearList: 'Remove everything from your shopping list?',
  copyList: 'Copy list',
  listCopied: 'Copied!',
  sortLabel: 'Sort',
  sortNewest: 'Newest first',
  sortOldest: 'Oldest first',
  sortAz: 'Title A–Z',
  sortZa: 'Title Z–A',
  sortQuickest: 'Quickest first',
  errDeleteFailed: (title: string) =>
    `"${title}" could not be deleted from the cloud, so it is back in your cookbook. Check your connection and try again.`,

  // Share page
  loadingShared: 'Loading shared recipes...',
  linkNotFound: 'Link not found',
  shareNotFound: 'Share link not found or expired.',
  goToApp: 'Go to ChefSocial →',
  sharedWithYou: (n: number) => (n === 1 ? 'A recipe was shared with you' : `${n} recipes were shared with you`),
  saveAllToCookbook: 'Save all to my Cookbook',
  saved: 'Saved!',
  save: 'Save',
  saveFailed: 'Failed to save. Please try again.',
  makeYourOwn: 'Make your own cookbook at ChefSocial →',

  // Share options and book maker
  shareOrBook: 'Share or make a book',
  shareWhich: 'Which recipes?',
  shareWhole: 'Whole cookbook',
  shareChosen: 'My selection',
  shareByMeal: 'By meal',
  shareByCuisine: 'By cuisine',
  shareTabLink: 'Send a link',
  shareTabPerson: 'To a ChefSocial user',
  shareTabBook: 'Book or PDF',
  shareLinkHelp: 'Anyone with the link can view the recipes for 30 days, and save them in their own cookbook.',
  shareMakeLink: 'Make the link',
  shareSend: 'Send with...',
  sharePersonHelp: 'The recipes appear in their app the next time they open it. They see your name and email address. No email is sent, so let them know.',
  sharePersonEmail: 'Their Google email address',
  sharePersonSend: 'Send recipes',
  sharePersonBusy: 'Sending...',
  sharePersonDone: (email: string) => `Sent. The recipes are waiting for ${email}.`,
  sharedText: (n: number) => (n === 1 ? 'A recipe for you' : `${n} recipes for you`),
  bookStyle: 'Style',
  bookFull: 'Book with cover, contents and chapters',
  bookLoose: 'Just the recipes',
  bookTitle: 'Title',
  bookSubtitle: 'Line below the title (optional)',
  bookSubtitleHint: 'For example: family recipes, Christmas 2026',
  bookCover: 'Cover photo (optional)',
  bookCoverPick: 'Choose a photo',
  bookCoverRemove: 'Remove photo',
  bookChapters: 'Chapters',
  bookByMeal: 'By meal',
  bookByCuisine: 'By cuisine',
  bookByName: 'No chapters, A to Z',
  bookPaper: 'Paper',
  bookPhotos: 'Photos of the dishes',
  bookPhotosMany: 'With this many recipes the photos can take a few minutes.',
  bookCompact: 'Save paper: short recipes share a page',
  bookMake: 'Make the PDF',
  bookHelp: 'The print window opens. Print from there, or save or send it as a PDF.',
  bookLoading: (done: number, total: number) => `Loading photos: ${done} of ${total}`,
  inboxFrom: (name: string, n: number) => `${name} shared ${n} ${plural(n, 'recipe', 'recipes')} with you`,
  inboxOpen: 'View',
  inboxDismiss: 'Remove',
  savingShared: (done: number, total: number) => `Saving ${done} of ${total}...`,
  signInToSave: 'Sign in with Google to save',
  openCookbook: 'Open my cookbook',
  viewRecipe: 'View recipe',

  // PDF
  pdfCookbookTitle: 'My Cookbook',
  pdfContents: 'Contents',
  pdfPrep: 'Prep',
  pdfCook: 'Cook',
  pdfServes: 'Serves',
  pdfSource: 'Source',
  pdfUntitled: 'Untitled recipe',
  pdfMoreRecipes: 'More Recipes',

  // Week menu
  planNav: '📅 Week menu',
  shoppingNav: '🛒 Groceries',
  planTitle: 'Week menu',
  thisWeek: 'This week',
  nextWeek: 'Next week',
  weekOf: (date: string) => `Week of ${date}`,
  previousWeekLabel: 'Previous week',
  nextWeekLabel: 'Following week',
  today: 'Today',
  fillWeek: '✨ Fill my week',
  swipePick: '👆 Pick by swiping',
  planToShopping: (n: number) => `🛒 Groceries for ${n} ${plural(n, 'dish', 'dishes')}`,
  planPreferences: 'Preferences',
  planPeople: 'People',
  planFilters: { quick: 'Within 30 min', vegetarian: 'Vegetarian', protein: 'High protein', light: 'Up to 600 kcal' },
  planAvoid: 'Rather not',
  planAvoidPlaceholder: 'mushrooms, fish',
  planAvoidNote: 'Searches the ingredient names. Not an allergy check: always read the recipe.',
  planCandidates: (n: number) => `${n} ${plural(n, 'recipe fits', 'recipes fit')}`,
  planNoCandidates: 'No dinner recipe fits these preferences. Loosen them, or pick one yourself.',
  planEmptyCookbook: 'Save some recipes first, then plan your week with them.',
  addDish: '+ Dish',
  dayOff: 'Not cooking',
  dayOffUndo: 'Cook after all',
  swapDish: 'Another dish',
  removeDish: 'Remove',
  moveDish: 'Move to another day',
  chooseDish: (day: string) => `Dish for ${day}`,
  minutes: (n: number) => `${n} min`,
  peopleCount: (n: number) => `${n} ${plural(n, 'person', 'people')}`,
  fewerPeople: 'Fewer people',
  morePeople: 'More people',
  addToPlan: '📅 Add to week menu',
  addedToPlan: (day: string) => `✓ Planned for ${day}`,
  swipeFor: (day: string) => `For ${day}`,
  swipeNo: 'Skip',
  swipeYes: 'Pick',
  swipeDone: 'No more recipes that fit.',
  addItemPlaceholder: 'Add something yourself',
  add: 'Add',
  aisles: {
    produce: 'Fruit & vegetables', meat: 'Meat, fish & veggie', dairy: 'Dairy & eggs', bakery: 'Bread', pantry: 'Pantry',
    spices: 'Herbs & spices', frozen: 'Frozen', drinks: 'Drinks', other: 'Other',
  },
  pasteTitle: 'Paste recipe text',
  pasteHelp: 'Copy the text from any app, website or message. Several links at once work too, one per line.',
  pastePlaceholder: 'Title, ingredients and steps...',
  pastedLinks: 'Pasted links',
  bulkTitle: 'Import your saved Instagram posts',
  bulkHelp: 'Instagram only gives your saved posts to you, so you download the list yourself once.',
  bulkSteps: [
    'In Instagram: Settings, Accounts Centre, Your information and permissions, Export your information.',
    'Choose Saved, JSON format and all time. Instagram emails you when it is ready.',
    'Download it, unzip it and choose the file with your saved posts here.',
  ],
  bulkChoose: 'Choose file',
  bulkNeedsSignIn: 'Sign in first: importing several recipes saves them to your account.',
  savedPosts: 'Saved posts',
  exportEmpty: 'No saved posts found in this file.',
  fromCookbook: 'Pick from my cookbook',
  createNew: '👩‍🍳 Make me a new recipe',
  createFromPantry: '👩‍🍳 Make a new recipe with this',
  creating: 'Making a recipe...',
  createdAvoided: (what: string) => `The new recipe contained something you leave out (${what}). Try again.`,
  scanTitle: 'Scan a paper recipe',
  scanHelp: (n: number) => `Handwritten, printed or from a magazine. Lay it flat in good light. Up to ${n} pages at once.`,
  scanCamera: 'Take a photo',
  scanPhotos: 'Choose photos',
  scanPage: (n: number) => `Page ${n}`,
  scanRemove: (n: number) => `Remove page ${n}`,
  scanRead: (n: number) => (n === 1 ? 'Read this page' : `Read these ${n} pages`),
  scanBusy: 'Reading...',
  scanUnreadable: 'This file is not a photo the app can read.',
  scanUnclear: 'Hard to read, please check:',
  doubles: 'Find doubles',
  doublesFound: (n: number) => (n === 1 ? '1 recipe looks saved twice' : `${n} recipes look saved twice`),
  doublesNone: 'No doubles found',
  doublesHelp: 'Compared on title and ingredients. Tap a recipe to look at it.',
  doubleSize: (i: number, s: number) => `${i} ${plural(i, 'ingredient', 'ingredients')}, ${s} ${plural(s, 'step', 'steps')}`,
  doubleRemove: 'Remove',
  doubleSure: 'Tap again to remove',
  looksLike: (title: string) => `This looks like "${title}", which you already have.`,
  autoSaved: '✓ Saved to your cookbook',
  picksTitle: 'Popular recipes to start with',
  picksHelp: 'Choose a site, untick what you do not want, and import the rest.',
  sitesTitle: 'Find recipes on popular sites',
  sitesHelp: 'Search there, then share or copy the link of a recipe you like to save it here.',
  sitesPlaceholder: 'lasagne, curry...',
  clipperTitle: 'For Albert Heijn and recipes behind a subscription',
  clipperHelp: 'A bookmark in Safari that saves the recipe you have open, also where you are signed in, such as Good Food. On a page with many recipes it shows them as a list to import.',
  clipperSteps: [
    'Copy the bookmark code below.',
    'In Safari, add any page as a bookmark and name it ChefSocial.',
    'Edit that bookmark and replace its address with the copied code.',
    'Open a recipe in Safari and tap the ChefSocial bookmark.',
  ],
  clipperCopy: 'Copy bookmark code',
  undo: 'Undo',
  notThisIngredient: 'Leave out an ingredient',
  rethought: (what: string, replaced: number, removed: number) =>
    `No more ${what}.` + (replaced ? ` ${replaced} ${plural(replaced, 'dish', 'dishes')} replaced.` : '')
    + (removed ? ` ${removed} ${plural(removed, 'day is', 'days are')} now empty: nothing else fits.` : ''),
  browseMeals: 'Browse by meal',
  cuisine: 'Cuisine',
  moreFilters: 'More filters',
  allMeals: 'All recipes',
  clearFilters: 'Clear filters',
  inTrolley: 'In the trolley',
  offline: 'No connection. Your cookbook, week menu and groceries still work; fetching new recipes does not.',
};

export type Strings = typeof en;

const nl: Strings = {
  signIn: 'Inloggen met Google',
  signingIn: 'Bezig met inloggen...',
  user: 'Gebruiker',
  newRecipe: '+ Nieuw recept',
  cookbookNav: '📚 Kookboek',
  whatToCook: '✨ Wat eten we?',
  myCookbook: (n) => `Mijn kookboek (${n})`,
  exportCookbook: 'Kookboek exporteren',
  resetImportCache: 'Importgeheugen wissen',
  logOut: 'Uitloggen',
  switchLanguage: 'English',

  pendingSyncWarning: (n) =>
    `${n} ${plural(n, 'recept', 'recepten')} op dit apparaat ${plural(n, 'staat', 'staan')} nog niet in de cloud ` +
    `en ${plural(n, 'is', 'zijn')} dus niet zichtbaar op je andere apparaten.`,
  syncing: 'Synchroniseren...',
  retrySync: 'Opnieuw synchroniseren',
  signInToSync: 'Log in om te synchroniseren',
  errOfflineCache: 'De database is nu niet bereikbaar - je opgeslagen kopie wordt getoond. Trek omlaag om het opnieuw te proberen.',
  errEmptyButLocal: (n) =>
    `De database gaf geen recepten terug, maar er staan er ${n} op dit apparaat. ` +
    'Die blijven bewaard in plaats van je kookboek te wissen - herlaad om het opnieuw te proberen.',
  errPermission: 'Geen toegang tot de database. Controleer of je Firestore Security Rules leestoegang toestaan.',
  errUnreachable: 'De database is niet bereikbaar. Opgeslagen gegevens worden getoond.',
  errSyncRemaining: (n, detail) =>
    `${n} ${plural(n, 'recept kon', 'recepten konden')} niet in de cloud worden opgeslagen${detail ? ` (${detail})` : ''}. ` +
    `${plural(n, 'Het staat', 'Ze staan')} alleen op dit apparaat.`,
  errMigration: 'Sommige recepten van dit apparaat konden niet worden geüpload. Ze staan nog lokaal opgeslagen.',
  errUnauthorizedDomain: (host) =>
    `Inloggen mislukt: dit domein (${host}) is niet toegestaan in je Firebase Console. ` +
    'Voeg het toe onder Authentication > Settings > Authorized domains.',
  errSignInDisabled:
    'Inloggen mislukt: inloggen met Google staat uit. Zet het aan in de Firebase Console onder Authentication > Sign-in method.',
  errLogin: (msg) => `Inloggen mislukt: ${msg}`,
  errLocalOnly: (title) =>
    `"${title}" is alleen op dit apparaat opgeslagen - de cloud was niet bereikbaar, ` +
    'dus het verschijnt nog niet op je andere apparaten.',
  recipeFallback: 'Recept',
  errUnsupportedUrl: 'Plak een link (https://...) naar een video of een receptpagina.',
  errSignInToShare: 'Log in om recepten te delen.',
  errSuggest: 'Er kon nu geen suggestie worden opgehaald.',
  youtubeTip: '💡 Tip: probeer een link van TikTok of Instagram',
  viewOriginal: 'Bekijk origineel',
  confirmDelete: 'Weet je zeker dat je dit recept wilt verwijderen?',

  copied: 'Gekopieerd!',
  copy: 'Kopiëren',

  urlPlaceholder: 'Plak een link van TikTok, Instagram, YouTube of een receptensite...',
  clearLink: 'Link wissen',
  clear: 'Wissen',
  extracting: 'Bezig met ophalen...',
  getRecipe: 'Recept ophalen',
  modeMood: 'Waar heb ik zin in',
  modePantry: 'Wat heb ik in huis',
  pantryTitle: 'Wat kan ik maken met…',
  pantryExplainer: 'Typ wat je in huis hebt, gescheiden door komma’s. Zout, peper, olie en suiker gaan we vanuit.',
  pantryPlaceholder: 'bijv. kip, rijst, ui, kokosmelk',
  pantryNothing: 'Niets in je kookboek gebruikt dit nog.',
  pantryAll: '✅ Je hebt alles',
  pantryHave: (n, total) => `Je hebt ${n} van ${total}`,
  pantryMissing: 'Mist:',
  perServing: 'per portie',
  nutritionEstimate: (kcal, p, c, f) => `≈ ${kcal} kcal · ${p} g eiwit · ${c} g koolhydraten · ${f} g vet`,
  nutritionAssumed: (n) => `schatting, uitgaande van ${n} ${n === 1 ? 'portie' : 'porties'}`,
  nutritionNote: 'schatting',
  estimatingNutrition: 'Voedingswaarden schatten...',
  cookingMode: 'Kookmodus',
  startCooking: '👩‍🍳 Start met koken',
  close: 'Sluiten',
  stepOf: (n, total) => `Stap ${n} van ${total}`,
  stepShort: (n) => `stap ${n}`,
  previous: 'Terug',
  next: 'Volgende',
  doneCooking: 'Klaar',
  startTimer: (label) => `Timer ${label}`,
  stopTimer: 'Timer stoppen',
  timerDone: 'Klaar!',
  allIngredients: 'Alle ingrediënten tonen',
  ingredientsForStep: 'Alleen deze stap',
  translating: 'Recept vertalen...',
  translateFailed: 'Dit recept kon nu niet worden vertaald; je ziet het origineel.',
  wakingServer: 'Server opstarten...',
  serverWakingHint: 'De server sliep en wordt nu opgestart. Dit kan tot een minuut duren.',
  serverDownHint: 'De server reageert nu niet. Je kunt het toch proberen, of het zo nog eens doen.',

  collection: 'Collectie',
  checkingRecipes: 'Kijken welke video’s recepten zijn...',
  selectedOf: (n, total) => `${n} van ${total} geselecteerd`,
  all: 'Alles',
  none: 'Geen',
  video: (n) => `Video ${n}`,
  alreadySaved: 'al opgeslagen',
  noRecipeFound: 'geen recept gevonden',
  importN: (n) => `${n} ${plural(n, 'recept', 'recepten')} importeren`,
  unfinishedImport: 'Onafgemaakte import',
  leftFromLastImport: (n) => `Er ${plural(n, 'staat', 'staan')} nog ${n} ${plural(n, 'recept', 'recepten')} van je vorige import klaar.`,
  resume: 'Hervatten',
  discard: 'Weggooien',
  importing: (done, total) => `Recepten importeren... ${done}/${total}`,
  importComplete: 'Import voltooid',
  importPaused: 'Import gepauzeerd',
  importStopped: 'Import gestopt',
  stillQueued: (n) => ` Er ${plural(n, 'staat', 'staan')} nog ${n} ${plural(n, 'recept', 'recepten')} in de wachtrij - druk op Hervatten om door te gaan.`,
  savedCount: (n) => `${n} opgeslagen`,
  skippedCount: (n) => `${n} had je al`,
  failedCount: (n) => `${n} mislukt`,
  starting: 'Starten...',
  keepTabOpen: 'Laat dit tabblad open. Recepten verschijnen in je kookboek zodra ze klaar zijn.',
  showProblems: (n) => `${n} ${plural(n, 'probleem', 'problemen')} tonen`,
  cancelImport: 'Import annuleren',
  dismiss: 'Sluiten',
  untitled: 'Naamloos',
  reasonSkippedBefore: 'Overgeslagen - bij een eerdere poging is in deze video geen recept gevonden',
  reasonNoIngredients: 'Er konden geen ingrediënten worden gevonden',
  reasonExtractionFailed: 'Ophalen mislukt',
  reasonRepeatedErrors: 'Herhaaldelijk tijdelijke fouten - de rest staat nog in de wachtrij.',

  saveAsPdf: 'Opslaan als PDF',
  shareRecipe: 'Recept delen',
  deleteRecipe: 'Recept verwijderen',
  ingredients: 'Ingrediënten',
  instructions: 'Bereiding',
  savedToCookbook: 'Opgeslagen in je kookboek!',
  saveToCookbook: 'Opslaan in kookboek',

  feelingLike: '✨ Waar heb ik zin in?',
  reset: 'Opnieuw',
  suggestExplainer: (n) =>
    `Zeg waar je zin in hebt. Kies uit de ${n} ${plural(n, 'recept', 'recepten')} in je kookboek, of laat een nieuw recept bedenken.`,
  moodPlaceholder: "Nog iets? bijv. 'niet te zwaar, geen oven, 20 minuten'",
  thinking: 'Even denken...',
  surpriseMe: 'Verras me',
  suggest: 'Voorstellen',
  saveFirst: 'Sla eerst een paar recepten op, dan valt er iets te kiezen.',
  considered: (n, total) => `De ${n} meest relevante van je ${total} recepten bekeken.`,
  nothingFits: 'Niets in je kookboek past daar echt bij. Kies minder opties of omschrijf het anders.',

  searchPlaceholder: "Zoeken (probeer 'kip' of 'chicken')...",
  clearSearch: 'Zoekopdracht wissen',
  cancel: 'Annuleren',
  select: 'Selecteren',
  deselectAll: 'Niets selecteren',
  selectAll: 'Alles selecteren',
  nSelected: (n) => `${n} geselecteerd`,
  selectHint: 'Tik op recepten, of houd er een vast en sleep',
  creatingLink: 'Link maken...',
  share: 'Delen',
  recipeCount: (n) => `${n} ${plural(n, 'recept', 'recepten')}`,
  loadingRecipes: 'Je recepten laden...',
  noMatch: 'Geen recepten gevonden die hierbij passen.',
  noRecipesYet: 'Nog geen recepten opgeslagen. Haal er een op om te beginnen!',
  servings: 'Porties',
  servingsCount: (n) => `${n} ${n === '1' ? 'persoon' : 'personen'}`,
  scaleAmount: (n) => `Hoeveelheid ×${n}`,
  fewer: 'Minder',
  more: 'Meer',
  resetScale: 'Origineel',
  editRecipe: 'Recept bewerken',
  fieldTitle: 'Titel',
  fieldDescription: 'Beschrijving',
  fieldPrep: 'Voorbereidingstijd',
  fieldCook: 'Bereidingstijd',
  fieldServings: 'Porties',
  fieldTags: 'Labels (gescheiden door komma’s)',
  fieldAmount: 'Hoeveelheid',
  fieldUnit: 'Eenheid',
  fieldItem: 'Ingrediënt',
  addIngredient: '+ Ingrediënt toevoegen',
  removeIngredient: 'Ingrediënt verwijderen',
  fieldSteps: 'Stappen (één per regel)',
  saveChanges: 'Wijzigingen opslaan',
  savingChanges: 'Opslaan...',
  errTitleRequired: 'Geef het recept een titel.',
  errEditFailed: (title) =>
    `De wijzigingen aan "${title}" konden niet in de cloud worden opgeslagen. Controleer je verbinding en probeer het opnieuw.`,
  shoppingList: 'Boodschappenlijst',
  shoppingButton: (n) => `🛒 Boodschappenlijst${n ? ` (${n})` : ''}`,
  addToShopping: '🛒 Op boodschappenlijst',
  onShoppingList: '✓ Op je boodschappenlijst',
  shoppingShort: 'Boodschappen',
  shoppingEmpty: 'Je boodschappenlijst is leeg. Voeg een recept toe vanaf de receptpagina, of selecteer er een paar in je kookboek.',
  shoppingFrom: (n) => `Uit ${n} ${plural(n, 'recept', 'recepten')}`,
  removeFromList: 'Weghalen',
  uncheckAll: 'Alles uitvinken',
  clearList: 'Lijst leegmaken',
  confirmClearList: 'Alles van je boodschappenlijst halen?',
  copyList: 'Lijst kopiëren',
  listCopied: 'Gekopieerd!',
  sortLabel: 'Sorteren',
  sortNewest: 'Nieuwste eerst',
  sortOldest: 'Oudste eerst',
  sortAz: 'Titel A–Z',
  sortZa: 'Titel Z–A',
  sortQuickest: 'Snelste eerst',
  errDeleteFailed: (title) =>
    `"${title}" kon niet uit de cloud worden verwijderd en staat daarom weer in je kookboek. Controleer je verbinding en probeer het opnieuw.`,

  loadingShared: 'Gedeelde recepten laden...',
  linkNotFound: 'Link niet gevonden',
  shareNotFound: 'Deellink niet gevonden of verlopen.',
  goToApp: 'Naar ChefSocial →',
  sharedWithYou: (n) => (n === 1 ? 'Er is een recept met je gedeeld' : `Er zijn ${n} recepten met je gedeeld`),
  saveAllToCookbook: 'Alles opslaan in mijn kookboek',
  saved: 'Opgeslagen!',
  save: 'Opslaan',
  saveFailed: 'Opslaan mislukt. Probeer het opnieuw.',
  makeYourOwn: 'Maak je eigen kookboek met ChefSocial →',

  shareOrBook: 'Delen of een boek maken',
  shareWhich: 'Welke recepten?',
  shareWhole: 'Hele kookboek',
  shareChosen: 'Mijn selectie',
  shareByMeal: 'Per maaltijd',
  shareByCuisine: 'Per keuken',
  shareTabLink: 'Link sturen',
  shareTabPerson: 'Naar een ChefSocial-gebruiker',
  shareTabBook: 'Boek of PDF',
  shareLinkHelp: 'Iedereen met de link kan de recepten 30 dagen bekijken en in het eigen kookboek opslaan.',
  shareMakeLink: 'Link maken',
  shareSend: 'Versturen met...',
  sharePersonHelp: 'De recepten verschijnen in de app zodra diegene die opent. Je naam en e-mailadres zijn zichtbaar. Er gaat geen e-mail uit, dus laat het even weten.',
  sharePersonEmail: 'Google-e-mailadres van de ander',
  sharePersonSend: 'Recepten sturen',
  sharePersonBusy: 'Versturen...',
  sharePersonDone: (email) => `Verstuurd. De recepten staan klaar voor ${email}.`,
  sharedText: (n) => (n === 1 ? 'Een recept voor jou' : `${n} recepten voor jou`),
  bookStyle: 'Stijl',
  bookFull: 'Boek met omslag, inhoud en hoofdstukken',
  bookLoose: 'Alleen de recepten',
  bookTitle: 'Titel',
  bookSubtitle: 'Regel onder de titel (optioneel)',
  bookSubtitleHint: 'Bijvoorbeeld: familierecepten, Kerst 2026',
  bookCover: 'Foto op de omslag (optioneel)',
  bookCoverPick: 'Kies een foto',
  bookCoverRemove: 'Foto weghalen',
  bookChapters: 'Hoofdstukken',
  bookByMeal: 'Per maaltijd',
  bookByCuisine: 'Per keuken',
  bookByName: 'Geen hoofdstukken, A tot Z',
  bookPaper: 'Papier',
  bookPhotos: "Foto's van de gerechten",
  bookPhotosMany: "Bij zoveel recepten kunnen de foto's een paar minuten duren.",
  bookCompact: 'Papier besparen: korte recepten delen een pagina',
  bookMake: 'PDF maken',
  bookHelp: 'Het afdrukvenster opent. Druk daar af, of bewaar of verstuur het als PDF.',
  bookLoading: (done, total) => `Foto's laden: ${done} van ${total}`,
  inboxFrom: (name, n) => `${name} heeft ${n} ${plural(n, 'recept', 'recepten')} met je gedeeld`,
  inboxOpen: 'Bekijken',
  inboxDismiss: 'Weghalen',
  savingShared: (done, total) => `${done} van ${total} opgeslagen...`,
  signInToSave: 'Log in met Google om op te slaan',
  openCookbook: 'Mijn kookboek openen',
  viewRecipe: 'Recept bekijken',

  pdfCookbookTitle: 'Mijn kookboek',
  pdfContents: 'Inhoud',
  pdfPrep: 'Voorbereiding',
  pdfCook: 'Bereiding',
  pdfServes: 'Personen',
  pdfSource: 'Bron',
  pdfUntitled: 'Naamloos recept',
  pdfMoreRecipes: 'Overige recepten',

  planNav: '📅 Weekmenu',
  shoppingNav: '🛒 Lijst',
  planTitle: 'Weekmenu',
  thisWeek: 'Deze week',
  nextWeek: 'Volgende week',
  weekOf: (date) => `Week van ${date}`,
  previousWeekLabel: 'Vorige week',
  nextWeekLabel: 'Week erna',
  today: 'Vandaag',
  fillWeek: '✨ Vul mijn week',
  swipePick: '👆 Kies met swipen',
  planToShopping: (n) => `🛒 Boodschappen voor ${n} ${plural(n, 'gerecht', 'gerechten')}`,
  planPreferences: 'Voorkeuren',
  planPeople: 'Personen',
  planFilters: { quick: 'Binnen 30 min', vegetarian: 'Vegetarisch', protein: 'Eiwitrijk', light: 'Max. 600 kcal' },
  planAvoid: 'Liever niet',
  planAvoidPlaceholder: 'champignons, vis',
  planAvoidNote: 'Zoekt in de namen van de ingrediënten. Geen allergiecheck: lees altijd het recept.',
  planCandidates: (n) => `${n} ${plural(n, 'recept past', 'recepten passen')}`,
  planNoCandidates: 'Geen hoofdgerecht past bij deze voorkeuren. Maak ze ruimer of kies zelf een recept.',
  planEmptyCookbook: 'Bewaar eerst een paar recepten, dan plan je daar je week mee.',
  addDish: '+ Gerecht',
  dayOff: 'Niet koken',
  dayOffUndo: 'Toch koken',
  swapDish: 'Ander gerecht',
  removeDish: 'Weghalen',
  moveDish: 'Naar een andere dag',
  chooseDish: (day) => `Gerecht voor ${day}`,
  minutes: (n) => `${n} min`,
  peopleCount: (n) => `${n} ${plural(n, 'persoon', 'personen')}`,
  fewerPeople: 'Minder personen',
  morePeople: 'Meer personen',
  addToPlan: '📅 In weekmenu',
  addedToPlan: (day) => `✓ Gepland voor ${day}`,
  swipeFor: (day) => `Voor ${day}`,
  swipeNo: 'Overslaan',
  swipeYes: 'Kiezen',
  swipeDone: 'Er zijn geen passende recepten meer.',
  addItemPlaceholder: 'Zelf iets toevoegen',
  add: 'Toevoegen',
  aisles: {
    produce: 'Groente & fruit', meat: 'Vlees, vis & vega', dairy: 'Zuivel & eieren', bakery: 'Brood', pantry: 'Voorraadkast',
    spices: 'Kruiden & specerijen', frozen: 'Diepvries', drinks: 'Dranken', other: 'Overig',
  },
  pasteTitle: 'Recepttekst plakken',
  pasteHelp: 'Kopieer de tekst uit een app, website of bericht. Meerdere links tegelijk kan ook, elk op een eigen regel.',
  pastePlaceholder: 'Titel, ingrediënten en stappen...',
  pastedLinks: 'Geplakte links',
  bulkTitle: 'Je opgeslagen Instagram-posts importeren',
  bulkHelp: 'Instagram geeft je opgeslagen posts alleen aan jou, dus download je de lijst één keer zelf.',
  bulkSteps: [
    'In Instagram: Instellingen, Accountcentrum, Je gegevens en machtigingen, Je gegevens exporteren.',
    'Kies Opgeslagen, formaat JSON en de hele periode. Instagram mailt je als het klaar is.',
    'Download het, pak het uit en kies hier het bestand met je opgeslagen posts.',
  ],
  bulkChoose: 'Bestand kiezen',
  bulkNeedsSignIn: 'Log eerst in: meerdere recepten importeren slaat ze op in je account.',
  savedPosts: 'Opgeslagen posts',
  exportEmpty: 'Geen opgeslagen posts gevonden in dit bestand.',
  fromCookbook: 'Kies uit mijn kookboek',
  createNew: '👩‍🍳 Bedenk een nieuw recept',
  createFromPantry: '👩‍🍳 Bedenk hier een nieuw recept mee',
  creating: 'Recept bedenken...',
  createdAvoided: what => `In het nieuwe recept zat iets dat je weglaat (${what}). Probeer het opnieuw.`,
  scanTitle: 'Papieren recept scannen',
  scanHelp: n => `Handgeschreven, gedrukt of uit een tijdschrift. Leg het plat in goed licht. Maximaal ${n} pagina's tegelijk.`,
  scanCamera: 'Foto maken',
  scanPhotos: "Foto's kiezen",
  scanPage: n => `Pagina ${n}`,
  scanRemove: n => `Pagina ${n} weghalen`,
  scanRead: n => (n === 1 ? 'Deze pagina lezen' : `Deze ${n} pagina's lezen`),
  scanBusy: 'Bezig met lezen...',
  scanUnreadable: 'Dit bestand is geen foto die de app kan lezen.',
  scanUnclear: 'Slecht leesbaar, controleer even:',
  doubles: 'Dubbele zoeken',
  doublesFound: n => (n === 1 ? '1 recept lijkt dubbel opgeslagen' : `${n} recepten lijken dubbel opgeslagen`),
  doublesNone: 'Geen dubbele gevonden',
  doublesHelp: 'Vergeleken op titel en ingrediënten. Tik op een recept om het te bekijken.',
  doubleSize: (i, s) => `${i} ${plural(i, 'ingrediënt', 'ingrediënten')}, ${s} ${plural(s, 'stap', 'stappen')}`,
  doubleRemove: 'Verwijderen',
  doubleSure: 'Tik nog eens om te verwijderen',
  looksLike: title => `Dit lijkt op "${title}", dat je al hebt.`,
  autoSaved: '✓ Opgeslagen in je kookboek',
  picksTitle: 'Populaire recepten om mee te beginnen',
  picksHelp: 'Kies een site, vink uit wat je niet wilt en importeer de rest.',
  sitesTitle: 'Zoek op bekende receptensites',
  sitesHelp: 'Zoek daar, en deel of kopieer de link van een recept om het hier te bewaren.',
  sitesPlaceholder: 'lasagne, curry...',
  clipperTitle: 'Voor Albert Heijn en recepten achter een abonnement',
  clipperHelp: 'Een bladwijzer in Safari die het geopende recept bewaart, ook waar je bent ingelogd, zoals Good Food. Op een pagina met veel recepten toont hij die als lijst om te importeren.',
  clipperSteps: [
    'Kopieer hieronder de code voor de bladwijzer.',
    'Voeg in Safari een willekeurige pagina toe als bladwijzer en noem die ChefSocial.',
    'Wijzig die bladwijzer en vervang het adres door de gekopieerde code.',
    'Open een recept in Safari en tik op de bladwijzer ChefSocial.',
  ],
  clipperCopy: 'Code kopiëren',
  undo: 'Ongedaan maken',
  notThisIngredient: 'Ingrediënt niet meer gebruiken',
  rethought: (what, replaced, removed) =>
    `Geen ${what} meer.` + (replaced ? ` ${replaced} ${plural(replaced, 'gerecht', 'gerechten')} vervangen.` : '')
    + (removed ? ` ${removed} ${plural(removed, 'dag is', 'dagen zijn')} nu leeg: er past niets anders.` : ''),
  browseMeals: 'Kies een maaltijd',
  cuisine: 'Keuken',
  moreFilters: 'Meer filters',
  allMeals: 'Alle recepten',
  clearFilters: 'Filters wissen',
  inTrolley: 'In het karretje',
  offline: 'Geen verbinding. Je kookboek, weekmenu en boodschappen werken gewoon; nieuwe recepten ophalen niet.',
};

export const STRINGS: Record<Lang, Strings> = { en, nl };

/**
 * Dutch names for the labels a recipe can carry: the tag vocabulary the
 * extractor is told to use (backend/main.py, parse_with_llm) plus the labels
 * derived in lib/labels.ts, and the mood chips. Keys are normalised with `labelKey`. A tag outside
 * this list is shown as-is.
 */
const LABELS_NL: Record<string, string> = {
  // Meals
  'breakfast': 'Ontbijt',
  'brunch': 'Brunch',
  'lunch': 'Lunch',
  'dinner': 'Diner',
  'snack': 'Snack',
  'dessert': 'Dessert',
  'appetizer': 'Voorgerecht',
  'drink': 'Drankje',
  // Dishes
  'airfryer': 'Airfryer',
  'ai recipe': 'AI-recept',
  'bbq': 'BBQ',
  'slow cooker': 'Slowcooker',
  'pasta': 'Pasta',
  'pizza': 'Pizza',
  'burger': 'Burger',
  'sandwich': 'Broodje',
  'wrap': 'Wrap',
  'tacos': 'Taco’s',
  'salad': 'Salade',
  'bowl': 'Bowl',
  'soup': 'Soep',
  'stew': 'Stoofpot',
  'curry': 'Curry',
  'rice': 'Rijst',
  'meat': 'Vlees',
  'fish': 'Vis',
  'chicken': 'Kip',
  'vegetarian': 'Vegetarisch',
  'vegan': 'Veganistisch',
  'low carb': 'Koolhydraatarm',
  'high protein': 'Eiwitrijk',
  'smoothie': 'Smoothie',
  'cocktail': 'Cocktail',
  'sauce': 'Saus',
  'side': 'Bijgerecht',
  'other': 'Overig',
  'other cuisine': 'Overige keukens',
  // Extras
  'healthy': 'Gezond',
  'quick': 'Snel',
  'spicy': 'Pittig',
  'traditional': 'Traditioneel',
  'one pan': 'Eén pan',
  // Derived (lib/labels.ts)
  'under 20 min': 'Binnen 20 min',
  'under 40 min': 'Binnen 40 min',
  'about an hour': 'Ongeveer een uur',
  'low & slow': 'Lang en langzaam',
  'beef': 'Rund',
  'pork': 'Varken',
  'seafood': 'Zeevruchten',
  'lamb': 'Lam',
  'bbq / grill': 'BBQ / grill',
  'oven': 'Oven',
  'no cook': 'Zonder koken',
  '5 ingredients or fewer': 'Max. 5 ingrediënten',
  'under 500 kcal': 'Onder 500 kcal',
  // Cuisines (derived, lib/labels.ts)
  'mexican': 'Mexicaans',
  'italian': 'Italiaans',
  'chinese': 'Chinees',
  'japanese': 'Japans',
  'korean': 'Koreaans',
  'thai': 'Thais',
  'vietnamese': 'Vietnamees',
  'indian': 'Indiaas',
  'indonesian': 'Indonesisch',
  'middle eastern': 'Midden-Oosters',
  'turkish': 'Turks',
  'greek': 'Grieks',
  'moroccan': 'Marokkaans',
  'spanish': 'Spaans',
  'french': 'Frans',
  'dutch': 'Hollands',
  'american': 'Amerikaans',
  // Mood chips (lib/recommend.ts)
  'quick (under 20 min)': 'Snel (binnen 20 min)',
  'comfort food': 'Comfortfood',
  'healthy & light': 'Gezond & licht',
  'one pan / minimal washing up': 'Eén pan / weinig afwas',
  'cooking to impress': 'Om indruk te maken',
  // Ingredient groups the extractor commonly uses
  'main': 'Basis',
  'marinade': 'Marinade',
  'batter': 'Beslag',
  'dressing': 'Dressing',
  'topping': 'Topping',
  'garnish': 'Garnering',
  'filling': 'Vulling',
  'dough': 'Deeg',
  'glaze': 'Glazuur',
};

/** The label as it should be shown in `lang`. */
export function labelText(value: string, lang: Lang): string {
  if (lang === 'en') return value;
  return LABELS_NL[labelKey(value)] ?? value;
}

/**
 * The stored (English) value for a label typed in `lang`: "Ontbijt" ->
 * "Breakfast". Labels are stored in English so filters and PDF chapters keep
 * one spelling; text that is not a known label is kept as typed.
 */
export function labelValueFromText(text: string, lang: Lang): string {
  const typed = text.trim();
  if (lang === 'en' || !typed) return typed;
  const key = labelKey(typed);
  for (const [english, dutch] of Object.entries(LABELS_NL)) {
    if (labelKey(dutch) === key) {
      return english.replace(/(^|[\s/-])\p{L}/gu, m => m.toUpperCase());
    }
  }
  return typed;
}

/** Every spelling of a label, for search: the stored value plus its Dutch name. */
export function labelSpellings(value: string): string[] {
  const nlName = LABELS_NL[labelKey(value)];
  return nlName && nlName !== value ? [value, nlName] : [value];
}

// ---------------------------------------------------------------------------

const STORAGE_KEY = 'chefSocial_lang';

/** The language for code outside React (the import hook, PDF export). Kept in
 *  step with the provider below. */
let currentLang: Lang = 'en';

export function getLang(): Lang {
  return currentLang;
}

export function getStrings(): Strings {
  return STRINGS[currentLang];
}

/** The stored or browser language, readable before the provider has applied
 *  it (it starts as English to match the server render). */
export function preferredLang(): Lang {
  return detectLang();
}

function detectLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'nl') return stored;
  } catch { /* storage blocked */ }
  if (typeof navigator !== 'undefined') {
    const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
    if (prefs.some(l => l?.toLowerCase().startsWith('nl'))) return 'nl';
  }
  return 'en';
}

interface LangContextValue {
  lang: Lang;
  t: Strings;
  setLang: (lang: Lang) => void;
}

const LangContext = React.createContext<LangContextValue>({
  lang: 'en',
  t: en,
  setLang: () => {},
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  // Starts as English so the server render and first client render agree; the
  // stored / browser preference is applied straight after mount.
  const [lang, setLangState] = React.useState<Lang>('en');

  React.useEffect(() => {
    setLangState(detectLang());
  }, []);

  React.useEffect(() => {
    currentLang = lang;
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = React.useCallback((next: Lang) => {
    currentLang = next;
    setLangState(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* storage blocked */ }
  }, []);

  const value = React.useMemo(() => ({ lang, t: STRINGS[lang], setLang }), [lang, setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangContextValue {
  return React.useContext(LangContext);
}
