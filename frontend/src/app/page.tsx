'use client';

/** In-flight drag-selection. Held in a ref: it changes on every pointermove
 *  and must not re-render the grid. */
type DragState = {
  kind: 'paint' | 'marquee';
  mode: 'select' | 'deselect';
  startIdx: number;
  /** Recipe keys in the order shown, snapshotted when the drag starts, so a
   *  re-render mid-drag cannot shift what the run refers to. */
  keys: string[];
  base: Set<string>;
  startX: number;
  startY: number;
  pointerId: number;
  armed: boolean;
  longPress: ReturnType<typeof setTimeout> | null;
};

type MarqueeRect = { left: number; top: number; width: number; height: number };

import React, { useState } from 'react';
import { Recipe } from '../types';
import styles from './page.module.css';
import extras from '../components/extras.module.css';
import { auth, db } from '../firebase';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  signOut, 
  onAuthStateChanged 
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  deleteDoc,
  query,
  where,
  setDoc
} from 'firebase/firestore';
import { apiPost, ApiError } from '../lib/api';
import { sharedLinkFromSearch, withoutShareParams } from '../lib/share';
import { useBackendStatus, wakeBackend } from '../lib/warmup';
import {
  saveRecipeToCloud,
  updateRecipeInCloud,
  recipeKey,
  isSameRecipe,
  ingredientQuantity,
  videoIdFromUrl,
  isPlatformUrl,
  isWebUrl,
  thumbnailSrc,
  withoutCountUnits,
  findSavedRecipe,
  forCookbook,
  loadFailedImportIds,
  clearFailedImportIds,
} from '../lib/recipes';
import { useTyping } from '../hooks/useTyping';
import { useCollectionImport, CollectionVideo } from '../hooks/useCollectionImport';
import { addPendingSync, flushPendingSync, loadPendingSync, mergeSynced } from '../lib/sync';
import { MOOD_CHIPS, recommendFromCookbook, Suggestion } from '../lib/recommend';
import { hasLabel, labelValues } from '../lib/labels';
import { cuisineCategories, cuisineOf, extraFilters, Meal, mealCategories } from '../lib/categories';
import { Clip, readClip, readClipList } from '../lib/paste';
import { findDouble } from '../lib/doubles';
import { toPage } from '../lib/scan';
import MoreWays from '../components/MoreWays';
import DoublesView from '../components/DoublesView';
import CategoryPicker from '../components/CategoryPicker';
import { exportRecipesToPdf } from '../lib/printExport';
import { getStrings, labelText, preferredLang, useLang } from '../lib/i18n';
import { displayQuantity } from '../lib/quantity';
import { scaleSteps } from '../lib/steps';
import { pantryMatches } from '../lib/pantry';
import { hasCurrentNutrition, needsNutrition } from '../lib/nutrition';
import { fetchNutrition, NUTRITION_BATCH } from '../lib/nutritionApi';
import { Nutrition } from '../types';
import { asEdited, fetchTranslation, localized, needsTranslation, withTranslation } from '../lib/translate';
import { matchesQuery, searchableText } from '../lib/search';
import { localizeError } from '../lib/errors';
import { isSortOrder, sortRecipes, SortOrder } from '../lib/sort';
import { parseServings, scaleRecipe } from '../lib/scale';
import {
  addEntry, addExtra, EMPTY_LIST, loadShoppingList, removeEntry, removeExtra, saveShoppingList, setPlanEntries, ShoppingList, toggleChecked,
} from '../lib/shopping';
import ServingsStepper from '../components/ServingsStepper';
import RecipeEditor from '../components/RecipeEditor';
import ShoppingListView from '../components/ShoppingListView';
import CookingMode from '../components/CookingMode';
import WeekPlanView, { dayLabel } from '../components/WeekPlanView';
import { addDays, addMeal, containsAvoided, EMPTY_PLAN, loadPlan, MealPlan, planEntries, savePlan, toDay } from '../lib/plan';
import { useStateSync } from '../hooks/useStateSync';
import { registerOffline, useOnline } from '../lib/offline';

interface User {
  id: string;
  email: string;
  name?: string;
  avatar_url?: string;
  token: string;
}

function HomeContent() {
  const { t, lang, setLang } = useLang();
  // Starts waking the (free-plan, sleeping) backend as soon as the app opens.
  const backendStatus = useBackendStatus();
  const online = useOnline();
  React.useEffect(registerOffline, []);
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [savedRecipes, setSavedRecipes] = useState<Recipe[]>([]);
  // The recipe that was just saved by itself, so that can be undone.
  const [creating, setCreating] = useState(false);
  const [autoSaved, setAutoSaved] = useState<Recipe | null>(null);
  /** A saved recipe that the one just saved looks like. */
  const [autoSavedDouble, setAutoSavedDouble] = useState<Recipe | null>(null);
  /** Words of a scanned recipe the AI could not read with certainty. */
  const [unclear, setUnclear] = useState<{ of: Recipe; words: string[] } | null>(null);
  const [showDoubles, setShowDoubles] = useState(false);
  const savedRecipesRef = React.useRef<Recipe[]>([]);

  // Collection import state
  const [collectionVideos, setCollectionVideos] = useState<CollectionVideo[] | null>(null);
  const [collectionTitle, setCollectionTitle] = useState<string | null>(null);
  const [classifying, setClassifying] = useState(false);
  const [selectedVideoIds, setSelectedVideoIds] = useState<Set<string>>(new Set());
  const [importedVideoIds, setImportedVideoIds] = useState<Set<string>>(new Set());
  // Videos that previously extracted to zero ingredients; skipped on later runs.
  const [failedVideoIds, setFailedVideoIds] = useState<Set<string>>(new Set());
  const { progress: importProgress, start: startImport, cancel: cancelImport, resume: resumeImport, dismiss: dismissImport, resumable } = useCollectionImport();
  const [cookbookLoading, setCookbookLoading] = useState(false);
  const [cookbookError, setCookbookError] = useState<string | null>(null);
  // Recipes that were saved while signed in but never reached Firestore.
  const [pendingSync, setPendingSync] = useState<Recipe[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = React.useRef<HTMLDivElement>(null);

  // Mirrors savedRecipes for callbacks that outlive the render they were made in.
  React.useEffect(() => { savedRecipesRef.current = savedRecipes; }, [savedRecipes]);

  // Close user menu on outside click
  React.useEffect(() => {
    if (!userMenuOpen) return;
    const handler = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [userMenuOpen]);

  // Videos from TikTok/Instagram/YouTube, or any recipe website.
  const isSupportedRecipeUrl = (raw: string): boolean => {
    return isWebUrl(raw);
  };

  // Load saved recipes and user on mount
  React.useEffect(() => {
    // 0. Load previously imported TikTok video IDs to avoid redundant Groq calls
    const storedIds = localStorage.getItem('chefSocial_imported_video_ids');
    if (storedIds) {
      try { setImportedVideoIds(new Set(JSON.parse(storedIds))); } catch { /* ignore */ }
    }
    setFailedVideoIds(loadFailedImportIds());
    setPendingSync(loadPendingSync());

    // 1. Immediately hydrate from cache (for instant visibility)
    const cachedCookbook = localStorage.getItem('chefSocial_cached_cookbook');
    if (cachedCookbook) {
      try {
        setSavedRecipes(JSON.parse(cachedCookbook));
      } catch (e) {
        console.error('Failed to parse cached cookbook', e);
      }
    }

    // 2. Listen to Auth State
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        // Refreshing an expired token needs a connection; without one the
        // user is still signed in and must not be shown as signed out.
        const token = await firebaseUser.getIdToken().catch(() => '');
        const userData = {
          id: firebaseUser.uid,
          email: firebaseUser.email || '',
          name: firebaseUser.displayName || '',
          avatar_url: firebaseUser.photoURL || '',
          token: token
        };
        setUser(userData);
        localStorage.setItem('chefSocial_user', JSON.stringify(userData));
        fetchCloudRecipes(firebaseUser.uid);
      } else {
        setUser(null);
        localStorage.removeItem('chefSocial_user');
        // If not logged in, load from local cookbook
        const saved = localStorage.getItem('chefSocial_cookbook');
        if (saved && !cachedCookbook) {
          try {
            const local: Recipe[] = JSON.parse(saved);
            const tidied = local.map(r => withoutCountUnits(r) ?? r);
            setSavedRecipes(tidied);
            if (tidied.some((r, i) => r !== local[i])) {
              localStorage.setItem('chefSocial_cookbook', JSON.stringify(tidied));
            }
          } catch (e) {
            console.error('Failed to load old cookbook', e);
          }
        }
      }
    });

    return () => unsubscribe();
  }, []);

  const fetchCloudRecipes = async (uid: string) => {
    setCookbookLoading(true);
    setCookbookError(null);
    try {
      const q = query(collection(db, 'recipes'), where('user_id', '==', uid));
      const querySnapshot = await getDocs(q);
      const recipes: Recipe[] = [];
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        recipes.push({
          id: doc.id,
          title: data.title,
          description: data.description || '',
          ingredients: data.ingredients || [],
          instructions: data.instructions || [],
          tags: data.tags || [],
          image_url: data.image_url || null,
          prep_time: data.prep_time || null,
          cook_time: data.cook_time || null,
          servings: data.servings || null,
          source_url: data.source_url || null,
          video_id: data.video_id || null,
          created_at: typeof data.created_at === 'number' ? data.created_at : undefined,
          language: data.language === 'nl' || data.language === 'en' ? data.language : undefined,
          translations: data.translations || undefined,
          nutrition: data.nutrition || undefined,
        });
      });
      // An empty result is only trustworthy when it came from the server AND we
      // had nothing to begin with.
      //
      // getDocs() falls back to the SDK's offline cache when it cannot reach
      // Firestore, and resolves successfully - so a moment of bad signal on a
      // phone yields an EMPTY snapshot with no error, indistinguishable from
      // "this account has no recipes". The old code then wrote that emptiness
      // over chefSocial_cached_cookbook, destroying the only local copy. That is
      // how a 318-recipe cookbook rendered as "No recipes saved yet".
      const known = savedRecipesRef.current;
      if (recipes.length === 0 && known.length > 0) {
        setCookbookError(
          querySnapshot.metadata.fromCache
            ? getStrings().errOfflineCache
            : getStrings().errEmptyButLocal(known.length),
        );
        return; // Leave savedRecipes and the cache exactly as they are.
      }

      // Older recipes can carry "piece"/"stuk" as a unit ("1 stuk ei"). Show
      // them tidied straight away and write the tidied copies back once.
      const tidied = recipes.map(r => withoutCountUnits(r) ?? r);
      const toRewrite = tidied.filter((r, i) => r !== recipes[i]);

      // Sort client-side (no index required)
      setSavedRecipes(tidied);
      if (!querySnapshot.metadata.fromCache || tidied.length > 0) {
        localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(tidied));
      }
      if (toRewrite.length && !querySnapshot.metadata.fromCache) {
        void (async () => {
          for (const r of toRewrite) {
            try {
              await updateRecipeInCloud(uid, r);
            } catch (e) {
              console.warn('Tidying a recipe failed; it will be retried next load', e);
            }
          }
        })();
      }

      // Hydrate imported IDs from the cloud to prevent duplicates across devices
      const cloudIds = new Set(
        recipes.map(r => r.video_id || videoIdFromUrl(r.source_url) || r.source_url).filter(Boolean) as string[]
      );
      setImportedVideoIds(prev => new Set([...prev, ...cloudIds]));

      // The database is reachable, so anything stuck in the queue can go up now.
      await retryPendingSync(uid, tidied);
    } catch (e: any) {
      console.error('Failed to fetch cloud recipes', e);
      if (e.code === 'permission-denied') {
        setCookbookError(getStrings().errPermission);
      } else {
        setCookbookError(getStrings().errUnreachable);
      }
    } finally {
      setCookbookLoading(false);
    }
  };

  /**
   * Re-pushes recipes whose cloud write failed earlier. Saves are idempotent
   * (deterministic doc ids), so a recipe that did land is simply overwritten.
   */
  const retryPendingSync = async (uid: string, base?: Recipe[]) => {
    if (loadPendingSync().length === 0) {
      setPendingSync([]);
      return;
    }
    setSyncing(true);
    try {
      const { synced, remaining, lastError } = await flushPendingSync(uid);
      setPendingSync(remaining);
      if (synced.length > 0) {
        setSavedRecipes(prev => {
          const next = mergeSynced(base ?? prev, synced);
          localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(next));
          return next;
        });
      }
      if (remaining.length > 0) {
        setCookbookError(getStrings().errSyncRemaining(remaining.length, lastError || ''));
      } else if (synced.length > 0) {
        setCookbookError(null);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleGoogleLogin = async () => {
    setAuthLoading(true);
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      const result = await signInWithPopup(auth, provider);
      const firebaseUser = result.user;
      
      const token = await firebaseUser.getIdToken();
      const userData = {
        id: firebaseUser.uid,
        email: firebaseUser.email || '',
        name: firebaseUser.displayName || '',
        avatar_url: firebaseUser.photoURL || '',
        token: token
      };
      setUser(userData);
      localStorage.setItem('chefSocial_user', JSON.stringify(userData));

      // Migrate local recipes to Cloud Firestore
      const localRecipes = localStorage.getItem('chefSocial_cookbook');
      if (localRecipes) {
        try {
          const recipes: Recipe[] = JSON.parse(localRecipes);
          for (const r of recipes) {
            await saveRecipeToCloud(firebaseUser.uid, r);
          }
          localStorage.removeItem('chefSocial_cookbook'); // Clear local after migration
        } catch (e) {
          console.error('Migration failed:', e);
          setCookbookError(t.errMigration);
        }
      }

      // Fetch all cloud recipes
      await fetchCloudRecipes(firebaseUser.uid);
    } catch (e: any) {
      if (e.code === 'auth/unauthorized-domain') {
        setError(t.errUnauthorizedDomain(window.location.hostname));
      } else if (e.code === 'auth/operation-not-allowed') {
        setError(t.errSignInDisabled);
      } else {
        setError(t.errLogin(e.message));
      }
      console.error('Google login error', e);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    setUserMenuOpen(false);
    try {
      // The week menu and list go with the account, unless something here has
      // not reached the cloud yet: then this device has the only copy.
      const clearState = stateIsSafe();
      await signOut(auth);
      setUser(null);
      if (clearState) {
        setPlan(EMPTY_PLAN);
        setShoppingList(EMPTY_LIST);
      }
      localStorage.removeItem('chefSocial_user');
      localStorage.removeItem('chefSocial_cached_cookbook');
      setSavedRecipes([]);
    } catch (e) {
      console.error('Logout failed:', e);
    }
  };

  const handleExportCookbook = () => {
    setUserMenuOpen(false);
    const data = JSON.stringify(savedRecipes, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chefsocial-cookbook-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearImportCache = () => {
    setUserMenuOpen(false);
    setImportedVideoIds(new Set());
    localStorage.removeItem('chefSocial_imported_video_ids');
    // Also forget videos that failed with "no ingredients", so they get retried.
    clearFailedImportIds();
    setFailedVideoIds(new Set());
  };

  /**
   * Puts a recipe back after its cloud delete failed. The old code only logged
   * the error: the recipe vanished from the screen but not from Firestore, and
   * came back on the next load as if the delete had been ignored.
   */
  const restoreAfterFailedDelete = (removed: Recipe) => {
    setSavedRecipes(prev => {
      if (prev.some(r => isSameRecipe(r, removed))) return prev;
      const next = [removed, ...prev];
      localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(next));
      return next;
    });
    setCookbookError(getStrings().errDeleteFailed(removed.title || getStrings().recipeFallback));
  };

  const saveRecipe = async (recipeToSave: Recipe) => {
    // Identity is video_id / source_url / doc id - NOT the title. Keying on the
    // title meant two recipes called "Chicken Curry" clobbered each other.
    const isAlreadySaved = savedRecipes.some(r => isSameRecipe(r, recipeToSave));

    if (isAlreadySaved) {
      const recipeToDelete = savedRecipes.find(r => isSameRecipe(r, recipeToSave));
      const newSaved = savedRecipes.filter(r => !isSameRecipe(r, recipeToSave));
      forgetImported(recipeToSave);
      setSavedRecipes(newSaved);

      if (!user) {
        localStorage.setItem('chefSocial_cookbook', JSON.stringify(newSaved));
      } else if (recipeToDelete?.id) {
        try {
          await deleteDoc(doc(db, 'recipes', recipeToDelete.id));
          localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(newSaved));
        } catch (e) {
          console.error('Failed to delete from Firestore', e);
          restoreAfterFailedDelete(recipeToDelete);
        }
      }
    } else {
      // Optimistic update. created_at is set here so an unsaved-to-cloud or
      // signed-out recipe still sorts as the newest.
      recipeToSave = { ...recipeToSave, created_at: recipeToSave.created_at || Date.now() };
      const optimistic = [recipeToSave, ...savedRecipes];
      setSavedRecipes(optimistic);

      if (user) {
        try {
          const savedRecipe = await saveRecipeToCloud(user.id, recipeToSave);
          setSavedRecipes(prev => {
            const next = [savedRecipe, ...prev.filter(r => !isSameRecipe(r, recipeToSave))];
            // Write the cache from the value we just computed. The old code
            // serialised the pre-update `savedRecipes` closure, so the cache drifted.
            localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(next));
            return next;
          });
        } catch (e) {
          // Never silently: a save that only reached localStorage looks
          // identical to a real one until you open the app on another device.
          console.error('Cloud save failed, kept locally', e);
          localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(optimistic));
          setPendingSync(addPendingSync(recipeToSave));
          setCookbookError(t.errLocalOnly(recipeToSave.title || t.recipeFallback));
        }
      } else {
        localStorage.setItem('chefSocial_cookbook', JSON.stringify(optimistic));
      }
    }
  };

  /** Invents a recipe for the mood, or from what is in the kitchen, and saves it. */
  const createRecipe = async (from: 'mood' | 'pantry') => {
    setCreating(true);
    setSuggestError(null);
    try {
      await wakeBackend();
      const made = await apiPost<Recipe>('/create-recipe', {
        ...(from === 'mood' ? { wish: moodText.trim(), moods: [...selectedMoods] } : { have: pantryText.trim() }),
        avoid: plan.avoid,
        people: plan.people,
        not_like: savedRecipesRef.current.slice(0, 30).map(r => r.title),
        language: lang,
      });
      // The AI was told what to leave out; do not rely on it having listened.
      if (containsAvoided(made, plan.avoid)) throw new Error(t.createdAvoided(plan.avoid));
      detailsFrom.current = 'suggest';
      await showAndSave(made, () => openAtTop('details'));
    } catch (err: any) {
      setSuggestError(err?.message || t.errSuggest);
    } finally {
      setCreating(false);
    }
  };

  const handleSuggest = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (savedRecipes.length === 0) return;
    setSuggestLoading(true);
    setSuggestError(null);
    setHasSuggested(true);
    try {
      const result = await recommendFromCookbook(savedRecipes, [...selectedMoods], moodText.trim(), 5, undefined, lang);
      setSuggestions(result.results);
      setSuggestIntro(result.intro);
      setSuggestConsidered({ considered: result.considered, total: result.total });
    } catch (err: any) {
      setSuggestions([]);
      setSuggestIntro('');
      setSuggestError(err?.message || t.errSuggest);
    } finally {
      setSuggestLoading(false);
    }
  };

  const clearMood = () => {
    setSelectedMoods(new Set());
    setMoodText('');
    setSuggestions([]);
    setSuggestIntro('');
    setSuggestError(null);
    setHasSuggested(false);
  };

  // The recipe is written in the UI language. Tags stay English either way
  // (see parse_with_llm), so filters and labels keep working across a
  // cookbook that mixes both.
  const extractSingleRecipe = async (videoUrl: string, language = lang): Promise<Recipe> => {
    const request = () => apiPost<Recipe>('/extract-recipe', { url: videoUrl.trim(), language });
    try {
      return await request();
    } catch (e) {
      // TikTok intermittently hands the server an empty page, and a waking
      // backend can drop the first request; one quiet retry fixes most of it.
      if (e instanceof ApiError && e.retryable && !e.dailyQuotaExhausted) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        return request();
      }
      throw e;
    }
  };

  /** Merges a recipe saved by the background import into local state + cache. */
  const mergeImportedRecipe = React.useCallback((saved: Recipe) => {
    setSavedRecipes(prev => {
      const next = [saved, ...prev.filter(r => !isSameRecipe(r, saved))];
      try {
        localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(next));
      } catch { /* quota */ }
      return next;
    });
    const key = saved.video_id || videoIdFromUrl(saved.source_url) || saved.source_url;
    if (key) {
      setImportedVideoIds(prev => {
        const next = new Set(prev).add(key);
        try {
          localStorage.setItem('chefSocial_imported_video_ids', JSON.stringify([...next]));
        } catch { /* quota */ }
        return next;
      });
    }
  }, []);

  /** Lets a removed recipe be picked again from a list of links. */
  const forgetImported = (removed: Recipe) => {
    const key = removed.video_id || videoIdFromUrl(removed.source_url) || removed.source_url;
    if (!key) return;
    setImportedVideoIds(prev => {
      const next = new Set(prev);
      next.delete(key);
      try {
        localStorage.setItem('chefSocial_imported_video_ids', JSON.stringify([...next]));
      } catch { /* quota */ }
      return next;
    });
  };

  /**
   * Shows a freshly fetched recipe and saves it straight away. Reads the account
   * from Firebase rather than from state: a link shared into the app is handled
   * by the first render, before the sign-in is known.
   */
  const showAndSave = async (found: Recipe, onShown?: () => void) => {
    if (!found.ingredients?.length) { setRecipe(found); onShown?.(); return; } // nothing worth keeping
    const { recipe: fresh, isNew } = forCookbook(found, savedRecipesRef.current);
    setRecipe(fresh);
    onShown?.();
    if (!isNew) return;
    const kept: Recipe = { ...fresh, created_at: Date.now() };
    const add = (prev: Recipe[]) => [kept, ...prev.filter(r => !isSameRecipe(r, kept))];

    await auth.authStateReady();
    const uid = auth.currentUser?.uid;
    setAutoSavedDouble(findDouble(kept, savedRecipesRef.current));
    setSavedRecipes(add);
    setAutoSaved(kept);
    if (!uid) {
      localStorage.setItem('chefSocial_cookbook', JSON.stringify(add(savedRecipesRef.current)));
      return;
    }
    try {
      const saved = await saveRecipeToCloud(uid, kept);
      mergeImportedRecipe(saved);
      setRecipe(cur => (cur && isSameRecipe(cur, saved) ? { ...cur, id: saved.id, created_at: saved.created_at } : cur));
    } catch (e) {
      console.error('Cloud save failed, kept locally', e);
      localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(add(savedRecipesRef.current)));
      setPendingSync(addPendingSync(kept));
      setCookbookError(getStrings().errLocalOnly(kept.title || getStrings().recipeFallback));
    }
  };

  const handleImportCollection = () => {
    if (!collectionVideos) return;
    if (!user) { setError(t.bulkNeedsSignIn); return; }
    setError(null);
    const toImport = collectionVideos.filter(v => selectedVideoIds.has(v.video_id ?? v.url));
    if (toImport.length === 0) return;

    setCollectionVideos(null);
    setCollectionTitle(null);
    setSelectedVideoIds(new Set());
    setView('cookbook');

    // The loop runs here in the tab rather than as a server background task.
    // Recipes stream into the cookbook as they finish.
    startImport(user.id, toImport, mergeImportedRecipe);
  };

  const handleResumeImport = () => resumeImport(mergeImportedRecipe);

  const handleExtract = async (e: React.FormEvent) => {
    e.preventDefault();
    await extractLink(url);
  };

  const extractLink = async (link: string, language = lang) => {
    if (!link) return;

    // Already in the cookbook: open the saved copy instead of fetching it
    // again (quicker, and it keeps any edits and translations).
    const existing = findSavedRecipe(link, savedRecipesRef.current);
    if (existing) {
      setError(null);
      setCollectionVideos(null);
      setCollectionTitle(null);
      setRecipe(existing);
      return;
    }

    if (!isSupportedRecipeUrl(link)) {
      setError(t.errUnsupportedUrl);
      return;
    }

    setLoading(true);
    setError(null);
    setRecipe(null);
    setCollectionVideos(null);
    setCollectionTitle(null);

    try {
      // If the backend is still starting, wait for it instead of letting the
      // request fail against a sleeping instance. A failed wake-up falls
      // through so the real error from the request is shown.
      await wakeBackend();

      let collectionData: { is_collection?: boolean; count?: number; videos?: CollectionVideo[]; collection_title?: string } | null = null;
      try {
        // Only video platforms have collections; skip the round trip for websites.
        if (isPlatformUrl(link)) collectionData = await apiPost('/extract-collection', { url: link.trim() });
      } catch {
        collectionData = null; // not a collection - fall through to single extraction
      }

      {
        if (collectionData && collectionData.is_collection && (collectionData.count ?? 0) > 0) {
          const videos: CollectionVideo[] = collectionData.videos ?? [];
          setCollectionVideos(videos);
          setCollectionTitle(collectionData.collection_title || t.collection);
          setLoading(false);

          setClassifying(true);
          // Fresh read: an import may have recorded new failures since mount.
          const failedNow = loadFailedImportIds();
          setFailedVideoIds(failedNow);
          // Already in the cookbook or failed before: shown greyed out, so never
          // pre-selected (they would only inflate the "selected" count).
          const withoutFailed = (ids: Set<string>) =>
            new Set([...ids].filter(k => !failedNow.has(k) && !importedVideoIds.has(k)));
          const selectAll = () => withoutFailed(new Set(videos.map(v => v.video_id ?? v.url)));
          try {
            // Chunked: asking one LLM call to emit hundreds of JSON objects
            // risks truncation, which silently marked every video as a recipe.
            const CHUNK = 50;
            const chunks: CollectionVideo[][] = [];
            for (let i = 0; i < videos.length; i += CHUNK) chunks.push(videos.slice(i, i + CHUNK));

            const settled = await Promise.allSettled(
              chunks.map(chunk =>
                apiPost<{ results: { video_id: string; is_recipe: boolean }[] }>(
                  '/classify-recipes',
                  { videos: chunk.map(v => ({ video_id: v.video_id, title: v.title })) },
                )
              )
            );

            const recipeIds = new Set<string>();
            settled.forEach((outcome, i) => {
              if (outcome.status === 'fulfilled') {
                outcome.value.results
                  .filter(r => r.is_recipe)
                  .forEach(r => recipeIds.add(r.video_id));
              } else {
                // Don't silently drop a chunk we couldn't classify - select it all.
                chunks[i].forEach(v => recipeIds.add(v.video_id ?? v.url));
              }
            });
            setSelectedVideoIds(recipeIds.size > 0 ? withoutFailed(recipeIds) : selectAll());
          } catch {
            setSelectedVideoIds(selectAll());
          } finally {
            setClassifying(false);
          }
          return;
        }
      }

      await showAndSave(await extractSingleRecipe(link, language));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Text the user copied, or the recipe the Safari bookmark took from a page.
  const extractText = async ({ text, url: source, image }: Clip, language = lang) => {
    const existing = source ? findSavedRecipe(source, savedRecipesRef.current) : null;
    setError(null);
    setCollectionVideos(null);
    setCollectionTitle(null);
    setRecipe(existing);
    if (existing) return;
    setLoading(true);
    try {
      await wakeBackend();
      await showAndSave(await apiPost<Recipe>('/parse-recipe-text', { text, language, source_url: source, image_url: image }));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  /** Photos of recipes on paper. One page can hold several recipes. */
  const scanRecipe = async (photos: File[]) => {
    setError(null);
    setLoading(true);
    try {
      let images: string[];
      try {
        images = await Promise.all(photos.map(p => toPage(p, photos.length)));
      } catch {
        throw new Error(t.scanUnreadable);
      }
      await wakeBackend();
      const { recipes } = await apiPost<{ recipes: Array<Recipe & { unclear?: string[] }> }>('/scan-recipe', { images, language: lang });
      for (const { unclear: words, ...found } of recipes) {
        await showAndSave(found);
        setUnclear(words?.length ? { of: found, words } : null);
        await new Promise(resolve => setTimeout(resolve, 50)); // lets the cookbook take it in before the next
      }
      if (recipes.length > 1) {
        setRecipe(null);
        setView('cookbook');
      }
      window.scrollTo({ top: 0 });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  /** A list of links goes through the same screen as a TikTok collection. */
  const reviewLinks = (items: CollectionVideo[], title: string) => {
    const failedNow = loadFailedImportIds();
    // Read from storage: on a page opened by the bookmark, state is still empty.
    let known = importedVideoIds;
    try {
      known = new Set([...known, ...JSON.parse(localStorage.getItem('chefSocial_imported_video_ids') || '[]')]);
    } catch { /* ignore */ }
    setError(null);
    setRecipe(null);
    setFailedVideoIds(failedNow);
    setCollectionVideos(items);
    setCollectionTitle(title);
    setSelectedVideoIds(new Set(items.map(v => v.video_id ?? v.url).filter(k => !failedNow.has(k) && !known.has(k))));
    window.scrollTo({ top: 0 });
  };

  // A link shared into the app (iPhone Shortcut or Android share sheet)
  // arrives as ?url= or ?text=. Show it in the field, start extracting, and
  // clean the address so a reload doesn't extract it again.
  const sharedLinkHandled = React.useRef(false);
  React.useEffect(() => {
    if (sharedLinkHandled.current) return;
    sharedLinkHandled.current = true;
    const clip = readClip(window.location.hash);
    if (clip) {
      window.history.replaceState(null, '', window.location.pathname);
      setView('home');
      void extractText(clip, preferredLang());
      return;
    }
    const list = readClipList(window.location.hash);
    if (list) {
      window.history.replaceState(null, '', window.location.pathname);
      setView('home');
      reviewLinks(list.items, list.title);
      return;
    }
    const link = sharedLinkFromSearch(window.location.search);
    if (!link) return;
    window.history.replaceState(null, '', withoutShareParams(window.location.pathname, window.location.search, window.location.hash));
    setView('home');
    setUrl(link);
    // The language provider applies the stored preference after this first
    // render, so read it directly or the recipe comes back in English.
    void extractLink(link, preferredLang());
    // Runs once on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeRecipe = async (target: Recipe) => {
    const removed = savedRecipes.find(r => isSameRecipe(r, target)) ?? target;
    const updated = savedRecipes.filter(r => !isSameRecipe(r, target));
    setSavedRecipes(updated);
    forgetImported(removed);

    if (user) {
      if (removed.id) {
        try {
          await deleteDoc(doc(db, 'recipes', removed.id));
        } catch (e) {
          console.error('Firestore delete failed', e);
          restoreAfterFailedDelete(removed);
          return;
        }
      }
      localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(updated));
    } else {
      localStorage.setItem('chefSocial_cookbook', JSON.stringify(updated));
    }
  };

  const handleDelete = async () => {
    if (!recipe || !confirm(t.confirmDelete)) return;
    setRecipe(null);
    setView('cookbook');
    await removeRecipe(recipe);
  };

  // --- Portions: target servings, or a multiplier when the recipe has no count.
  // The open recipe in the reader's language (see lib/translate.ts).
  const shownRecipe = React.useMemo(() => (recipe ? localized(recipe, lang) : null), [recipe, lang]);
  const baseServings = shownRecipe ? parseServings(shownRecipe.servings) : null;
  const [servingsTarget, setServingsTarget] = useState(1);
  const plannedPeople = React.useRef<number | null>(null);
  const [plannedDay, setPlannedDay] = useState<string | null>(null);
  const currentRecipeKey = recipe ? recipeKey(recipe) : '';
  React.useEffect(() => {
    // Opened from the week menu: show it for the number of people planned.
    setServingsTarget(baseServings ? plannedPeople.current ?? baseServings : 1);
    plannedPeople.current = null;
    setPlannedDay(null);
    setEditing(false);
    // Reset per recipe, not when the servings text is edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRecipeKey]);
  const scaleFactor = baseServings ? servingsTarget / baseServings : servingsTarget;
  const displayRecipe = React.useMemo(
    () => {
      if (!shownRecipe || scaleFactor === 1) return shownRecipe;
      const scaled = scaleRecipe(shownRecipe, scaleFactor, lang);
      // Amounts written in the steps ("Doe 250 g bloem...") follow too.
      return { ...scaled, instructions: scaleSteps(shownRecipe.instructions || [], shownRecipe.ingredients || [], scaleFactor, lang) };
    },
    [shownRecipe, scaleFactor, lang],
  );

  // --- Translating the open recipe into the reader's language, once.
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState(false);
  const translateAttempted = React.useRef(new Set<string>());
  const translateRun = React.useRef(0);
  React.useEffect(() => {
    if (!recipe || !needsTranslation(recipe, lang)) {
      setTranslateError(false);
      return;
    }
    const attemptKey = `${recipeKey(recipe)}|${lang}`;
    if (translateAttempted.current.has(attemptKey)) return;
    translateAttempted.current.add(attemptKey);

    const source = recipe;
    const run = ++translateRun.current;
    const isLatest = () => run === translateRun.current;
    setTranslating(true);
    setTranslateError(false);
    fetchTranslation(source, lang)
      .then(text => {
        const next = withTranslation(source, lang, text);
        // Only lands on the screen if that recipe is still the open one.
        setRecipe(cur => (cur && isSameRecipe(cur, source) ? next : cur));
        // Keep it with the saved copy too, so it is only ever translated once.
        if (savedRecipes.some(r => isSameRecipe(r, source))) {
          setSavedRecipes(prev => {
            const list = prev.map(r => (isSameRecipe(r, source) ? withTranslation(r, lang, text) : r));
            try {
              localStorage.setItem(user ? 'chefSocial_cached_cookbook' : 'chefSocial_cookbook', JSON.stringify(list));
            } catch { /* quota */ }
            return list;
          });
          const stored = savedRecipes.find(r => isSameRecipe(r, source));
          if (user && stored?.id) {
            updateRecipeInCloud(user.id, withTranslation(stored, lang, text)).catch(e =>
              console.warn('Saving translation failed', e));
          }
        }
      })
      .catch(e => {
        console.warn('Translation failed', e);
        if (isLatest()) setTranslateError(true);
      })
      .finally(() => {
        if (isLatest()) setTranslating(false);
      });
    // Re-run when another recipe opens or the language changes, not on every
    // cookbook update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe && recipeKey(recipe), lang, Boolean(recipe && needsTranslation(recipe, lang))]);

  // --- Nutrition per serving (lib/nutrition.ts): estimated once per recipe,
  // kept on the recipe and in the cloud.
  const applyNutrition = React.useCallback((found: Map<string, Nutrition>) => {
    if (found.size === 0) return;
    const withN = (r: Recipe): Recipe => {
      const n = found.get(recipeKey(r));
      return n ? { ...r, nutrition: n } : r;
    };
    setRecipe(cur => (cur ? withN(cur) : cur));
    setSavedRecipes(prev => {
      const next = prev.map(withN);
      try {
        localStorage.setItem(user ? 'chefSocial_cached_cookbook' : 'chefSocial_cookbook', JSON.stringify(next));
      } catch { /* quota */ }
      if (user) {
        next.forEach((r, i) => {
          if (r !== prev[i] && r.id) {
            updateRecipeInCloud(user.id, r).catch(e => console.warn('Saving nutrition failed', e));
          }
        });
      }
      return next;
    });
  }, [user]);

  const [estimatingNutrition, setEstimatingNutrition] = useState(false);
  const nutritionAttempted = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!recipe || !needsNutrition(recipe)) return;
    const key = `${recipeKey(recipe)}|${recipe.servings || ''}|${(recipe.ingredients || []).length}`;
    if (nutritionAttempted.current.has(key)) return;
    nutritionAttempted.current.add(key);
    setEstimatingNutrition(true);
    fetchNutrition([recipe])
      .then(applyNutrition)
      .catch(e => console.warn('Nutrition estimate failed', e))
      .finally(() => setEstimatingNutrition(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe && recipeKey(recipe), recipe && needsNutrition(recipe)]);

  // Fill in the rest of the cookbook quietly: three batches (24 recipes) per
  // visit, starting after a minute so it never competes with fetching or
  // translating a recipe, and stopping at the first error. The AI's free
  // daily quota is shared with those, and they matter more.
  const nutritionBackfillStarted = React.useRef(false);
  React.useEffect(() => {
    // Signed in only: the estimates are saved to the cloud, and the cookbook
    // must have finished loading from it first.
    if (nutritionBackfillStarted.current || !user || cookbookLoading || savedRecipes.length === 0) return;
    nutritionBackfillStarted.current = true;
    const queue = savedRecipes.filter(needsNutrition).slice(0, NUTRITION_BATCH * 3);
    if (queue.length === 0) return;
    void (async () => {
      await new Promise(resolve => setTimeout(resolve, 60_000));
      for (let i = 0; i < queue.length; i += NUTRITION_BATCH) {
        try {
          applyNutrition(await fetchNutrition(queue.slice(i, i + NUTRITION_BATCH)));
        } catch (e) {
          console.warn('Nutrition backfill paused', e);
          return; // quota or offline: try again next visit
        }
        await new Promise(resolve => setTimeout(resolve, 10_000));
      }
    })();
    // Not cancelled when the cookbook changes: it runs once per visit, and a
    // cancelled run would not start again until the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, cookbookLoading, savedRecipes.length]);

  // --- Cooking mode: step by step, screen kept on, timers.
  const [cooking, setCooking] = useState(false);
  React.useEffect(() => { setCooking(false); }, [currentRecipeKey]);

  // --- Editing a recipe in place.
  const [editing, setEditing] = useState(false);
  const handleSaveEdit = async (edited: Recipe) => {
    const original = recipe;
    if (!original) return;
    // The editor showed the text in the reader's language, so that is now the
    // recipe's language and older translations are out of date.
    const updated = asEdited(edited, lang);
    setRecipe(updated);
    setServingsTarget(parseServings(updated.servings) ?? 1);
    setEditing(false);
    const inCookbook = savedRecipes.some(r => isSameRecipe(r, original));
    if (!inCookbook) return; // Not saved yet: the edit rides along when it is.

    const replace = (list: Recipe[], next: Recipe) => list.map(r => (isSameRecipe(r, original) ? next : r));
    const optimistic = replace(savedRecipes, updated);
    setSavedRecipes(optimistic);
    if (!user) {
      localStorage.setItem('chefSocial_cookbook', JSON.stringify(optimistic));
      return;
    }
    try {
      const stored = await updateRecipeInCloud(user.id, updated);
      setSavedRecipes(prev => {
        const next = replace(prev, stored);
        localStorage.setItem('chefSocial_cached_cookbook', JSON.stringify(next));
        return next;
      });
    } catch (e) {
      console.error('Recipe update failed', e);
      setSavedRecipes(prev => replace(prev, original));
      setRecipe(current => (current && isSameRecipe(current, updated) ? original : current));
      setCookbookError(getStrings().errEditFailed(original.title || getStrings().recipeFallback));
    }
  };

  // --- Shopping list, kept on this device and synced below.
  const [shoppingList, setShoppingList] = useState<ShoppingList>(EMPTY_LIST);
  const shoppingLoaded = React.useRef(false);
  React.useEffect(() => {
    setShoppingList(loadShoppingList());
    shoppingLoaded.current = true;
  }, []);
  React.useEffect(() => {
    if (shoppingLoaded.current) saveShoppingList(shoppingList);
  }, [shoppingList]);
  const addToShopping = (recipes: Recipe[], factor = 1) => {
    setShoppingList(prev => recipes.reduce((list, r) => addEntry(list, {
      key: recipeKey(r),
      title: r.title || getStrings().recipeFallback,
      factor,
      ingredients: r.ingredients || [],
    }), prev));
  };
  const shoppingEntry = recipe ? shoppingList.entries.find(e => e.key === currentRecipeKey) : undefined;
  const onShoppingList = !!shoppingEntry && Math.abs(shoppingEntry.factor - scaleFactor) < 1e-9;

  // --- Week menu, kept on this device (lib/plan.ts) and synced below.
  const [plan, setPlan] = useState<MealPlan>(EMPTY_PLAN);
  // Kept here so closing a recipe returns to the week it was opened from.
  const [planWeek, setPlanWeek] = useState<string | null>(null);
  const planLoaded = React.useRef(false);
  React.useEffect(() => {
    setPlan(loadPlan());
    planLoaded.current = true;
  }, []);
  React.useEffect(() => {
    if (planLoaded.current) savePlan(plan);
  }, [plan]);
  // Both follow the account: the same week menu and list on every device.
  const [stateLoaded, setStateLoaded] = useState(false);
  React.useEffect(() => { setStateLoaded(true); }, []);
  const sharedState = React.useMemo(() => ({ plan, shopping: shoppingList }), [plan, shoppingList]);
  const stateIsSafe = useStateSync(user?.id ?? null, stateLoaded, sharedState, next => {
    setPlan(next.plan);
    setShoppingList(next.shopping);
  });

  const planToShopping = (monday: string) => {
    const entries = planEntries(plan, savedRecipes, monday, toDay(new Date()), r => localized(r, lang));
    setShoppingList(prev => setPlanEntries(prev, monday, entries));
    openAtTop('shopping');
  };
  const planOpenRecipe = (day: string) => {
    if (!recipe) return;
    setPlan(prev => addMeal(prev, day, recipe, baseServings ? servingsTarget : prev.people));
    setPlannedDay(day);
  };

  // Renders a clean printable document in a hidden iframe instead of
  // window.print() on the live page, which produced broken/blank output.
  const handlePrint = () => {
    if (displayRecipe) exportRecipesToPdf([displayRecipe], { lang });
  };

  const handleExportPdf = (recipesToExport: Recipe[], cookbook: boolean) => {
    if (recipesToExport.length === 0) return;
    // Recipes not yet translated print in their own language.
    exportRecipesToPdf(recipesToExport.map(r => localized(r, lang)), { cookbook, title: t.pdfCookbookTitle, lang });
  };

  const [shareLink, setShareLink] = useState<string | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const shareLinkRef = React.useRef<HTMLInputElement>(null);

  const copyShareLink = (link: string) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(() => {
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2500);
      }).catch(() => fallbackCopy(link));
    } else {
      fallbackCopy(link);
    }
  };

  const fallbackCopy = (link: string) => {
    // The visible input may not be mounted yet when auto-copy fires right
    // after link creation, so copy from a temporary off-screen textarea.
    const input = shareLinkRef.current;
    let copied = false;
    if (input) {
      input.select();
      input.setSelectionRange(0, 99999);
      copied = document.execCommand('copy');
    }
    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = link;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      ta.remove();
    }
    if (copied) {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    }
  };

  const handleShare = async (recipesToShare: Recipe[]) => {
    if (!user) { setError(t.errSignInToShare); return; }
    setShareLoading(true);
    try {
      // Math.random() is not cryptographically secure - its PRNG state is
      // recoverable from a few outputs, which made share links guessable.
      const shareToken = crypto.randomUUID().replace(/-/g, '');

      const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
      // Firestore rejects any object containing `undefined` field values, and
      // freshly extracted recipes have optional fields left undefined - which
      // made this write throw and no link was ever created. The JSON
      // round-trip strips them.
      const cleanRecipes: Recipe[] = JSON.parse(JSON.stringify(recipesToShare));
      await setDoc(doc(db, 'shared_links', shareToken), {
        recipes: cleanRecipes,
        created_by: user.id,
        created_at: Date.now(),
        expires_at: Date.now() + THIRTY_DAYS
      });

      const link = `${window.location.origin}/share/${shareToken}`;
      setShareLink(link);
      setTimeout(() => copyShareLink(link), 50);
    } catch (e: any) {
      setError(t.errShare(e.message));
    } finally {
      setShareLoading(false);
    }
  };

  // --- VIEW STATE ---
  type View = 'home' | 'cookbook' | 'details' | 'suggest' | 'shopping' | 'plan';
  const [view, setView] = useState<View>('home');
  // Each view keeps its own scroll position. They share one page, so without
  // this a new view opened wherever the previous one was scrolled to.
  const scrollPositions = React.useRef<Partial<Record<View, number>>>({});
  const goTo = (target: View) => {
    if (target === view) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    scrollPositions.current[view] = window.scrollY;
    setView(target);
  };
  const openAtTop = (target: View) => {
    scrollPositions.current[view] = window.scrollY;
    scrollPositions.current[target] = 0;
    setView(target);
  };
  React.useLayoutEffect(() => {
    window.scrollTo({ top: scrollPositions.current[view] ?? 0 });
  }, [view]);
  const typing = useTyping();
  // Where closing an open recipe goes back to.
  const detailsFrom = React.useRef<'cookbook' | 'plan' | 'suggest'>('cookbook');
  const openRecipe = (r: Recipe, from: 'cookbook' | 'plan' | 'suggest') => {
    detailsFrom.current = from;
    setRecipe(r);
    openAtTop('details');
  };
  const closeRecipe = () => {
    setRecipe(null);
    if (view !== 'details') return;
    setView(detailsFrom.current);
  };

  // --- "What am I feeling like?" ---
  const [selectedMoods, setSelectedMoods] = useState<Set<string>>(new Set());
  const [moodText, setMoodText] = useState('');
  // "What can I make with..." (lib/pantry.ts), next to the mood suggestions.
  const [suggestMode, setSuggestMode] = useState<'mood' | 'pantry'>('mood');
  const [pantryText, setPantryText] = useState('');
  const pantryResults = React.useMemo(
    () => (suggestMode === 'pantry' ? pantryMatches(savedRecipes, pantryText) : []),
    [suggestMode, savedRecipes, pantryText],
  );
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestIntro, setSuggestIntro] = useState('');
  const [suggestConsidered, setSuggestConsidered] = useState<{ considered: number; total: number } | null>(null);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [hasSuggested, setHasSuggested] = useState(false);
  const urlInputRef = React.useRef<HTMLInputElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const moodInputRef = React.useRef<HTMLInputElement>(null);

  // Close the open recipe / collection overlay on Escape
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (recipe) {
        closeRecipe();
      } else if (collectionVideos) {
        setCollectionVideos(null);
        setCollectionTitle(null);
        setSelectedVideoIds(new Set());
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [recipe, collectionVideos, view]);
  const [selectMode, setSelectMode] = useState(false);
  const [bulkSelected, setBulkSelected] = useState<Set<string>>(new Set());

  // --- Drag to select, the way Photos does it -----------------------------
  // A tap still toggles one recipe. Beyond that:
  //   mouse  - drag across cards to paint a run; drag from empty grid space to
  //            sweep a marquee; shift-click to extend from the last card.
  //   touch  - press and hold a card for a moment, then drag to paint. The
  //            hold is what keeps ordinary vertical scrolling working while
  //            select mode is on; without it every scroll would select.
  // Dragging from an unselected card selects the run, from a selected card it
  // deselects, so the same gesture undoes itself.
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef<DragState | null>(null);
  const didDragRef = React.useRef(false);
  const anchorRef = React.useRef<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);

  const LONG_PRESS_MS = 260;
  const DRAG_SLOP_PX = 8;

  const applyRun = (drag: DragState, toIdx: number) => {
    const lo = Math.min(drag.startIdx, toIdx);
    const hi = Math.max(drag.startIdx, toIdx);
    const next = new Set(drag.base);
    for (let i = lo; i <= hi; i++) {
      const k = drag.keys[i];
      if (!k) continue;
      if (drag.mode === 'select') next.add(k); else next.delete(k);
    }
    setBulkSelected(next);
  };

  const cardIdxAtPoint = (x: number, y: number): number | null => {
    const hit = document.elementFromPoint(x, y) as HTMLElement | null;
    const card = hit?.closest('[data-recipe-idx]') as HTMLElement | null;
    if (!card) return null;
    const n = Number(card.dataset.recipeIdx);
    return Number.isFinite(n) ? n : null;
  };

  const applyMarquee = (drag: DragState, x: number, y: number) => {
    const left = Math.min(drag.startX, x);
    const top = Math.min(drag.startY, y);
    const width = Math.abs(x - drag.startX);
    const height = Math.abs(y - drag.startY);
    setMarquee({ left, top, width, height });
    const next = new Set(drag.base);
    gridRef.current?.querySelectorAll<HTMLElement>('[data-recipe-idx]').forEach(card => {
      const r = card.getBoundingClientRect();
      const overlaps = r.right > left && r.left < left + width && r.bottom > top && r.top < top + height;
      if (!overlaps) return;
      const k = drag.keys[Number(card.dataset.recipeIdx)];
      if (k) next.add(k);
    });
    setBulkSelected(next);
  };

  /** Wires up a drag. `kind` is decided by where the pointer went down. */
  const beginDrag = (
    e: React.PointerEvent,
    kind: DragState['kind'],
    startIdx: number,
    mode: DragState['mode'],
    keys: string[],
  ) => {
    const drag: DragState = {
      kind,
      mode,
      startIdx,
      keys,
      base: new Set(bulkSelected),
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      // A mouse means business immediately; a finger has to hold first.
      armed: e.pointerType !== 'touch',
      longPress: null,
    };
    dragRef.current = drag;
    didDragRef.current = false;

    const finish = () => {
      if (drag.longPress) clearTimeout(drag.longPress);
      dragRef.current = null;
      setDragActive(false);
      setMarquee(null);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      document.removeEventListener('touchmove', blockScroll);
    };

    // Once the hold has armed a touch drag, the finger is painting, not
    // scrolling. touch-action cannot express that - the browser fixes it at
    // touchstart, before we know which gesture this is - so the scroll is
    // cancelled here instead. Without it the page scrolls out from under the
    // drag and only the first card ends up selected.
    const blockScroll = (ev: TouchEvent) => {
      if (drag.armed && ev.cancelable) ev.preventDefault();
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== drag.pointerId) return;
      const movedFar =
        Math.abs(ev.clientX - drag.startX) > DRAG_SLOP_PX ||
        Math.abs(ev.clientY - drag.startY) > DRAG_SLOP_PX;
      if (!drag.armed) {
        // Moved before the hold completed: this is a scroll, not a selection.
        if (movedFar) finish();
        return;
      }
      if (!movedFar && drag.kind === 'paint') return;
      didDragRef.current = true;
      setDragActive(true);
      if (drag.kind === 'marquee') {
        applyMarquee(drag, ev.clientX, ev.clientY);
        return;
      }
      const idx = cardIdxAtPoint(ev.clientX, ev.clientY);
      if (idx !== null) applyRun(drag, idx);
    };

    if (!drag.armed) {
      drag.longPress = setTimeout(() => {
        drag.armed = true;
        setDragActive(true);
        // The hold itself selects the card under the finger, so the gesture
        // reads as "grab this one and keep going".
        applyRun(drag, drag.startIdx);
        didDragRef.current = true;
      }, LONG_PRESS_MS);
    }

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
    if (e.pointerType === 'touch') {
      document.addEventListener('touchmove', blockScroll, { passive: false });
    }
  };

  // --- FILTERING & BILINGUAL SEARCH ---
  // First the meal, then the cuisine within it, then any other label
  // (lib/categories.ts). Counts always follow the choices above them.
  const [meal, setMeal] = useState<Meal | null>(null);
  const [cuisine, setCuisine] = useState<string | null>(null);
  const [extraLabels, setExtraLabels] = useState<string[]>([]);
  const meals = React.useMemo(() => mealCategories(savedRecipes), [savedRecipes]);
  const inMeal = React.useMemo(() => meals.find(m => m.value === meal)?.recipes ?? savedRecipes, [meals, meal, savedRecipes]);
  const cuisines = React.useMemo(() => cuisineCategories(inMeal), [inMeal]);
  const inCuisine = React.useMemo(() => (cuisine ? inMeal.filter(r => cuisineOf(r) === cuisine) : inMeal), [inMeal, cuisine]);
  const extraFacets = React.useMemo(() => extraFilters(inCuisine), [inCuisine]);
  const inCategory = React.useMemo(
    () => (extraLabels.length ? inCuisine.filter(r => extraLabels.every(l => hasLabel(r, l))) : inCuisine),
    [inCuisine, extraLabels],
  );
  const chooseMeal = (next: Meal | null) => { setMeal(next); setCuisine(null); setExtraLabels([]); };
  const chooseCuisine = (next: string | null) => { setCuisine(next); setExtraLabels([]); };

  // A category can disappear when the cookbook changes; drop it rather than
  // leaving the grid mysteriously empty.
  React.useEffect(() => {
    if (meal && !meals.some(m => m.value === meal)) chooseMeal(null);
    else if (cuisine && !cuisines.some(c => c.value === cuisine)) chooseCuisine(null);
  }, [meals, meal, cuisines, cuisine]);

  // Search text is built once per cookbook change rather than for every recipe
  // on every keystroke. The matching itself (Dutch <-> English synonyms, word
  // order, accents, short words) lives in lib/search.ts.
  const searchIndex = React.useMemo(
    () => new Map(savedRecipes.map(r => [r, searchableText(r)])),
    [savedRecipes],
  );

  // --- SORTING ---
  const [sortOrder, setSortOrderState] = useState<SortOrder>('newest');
  React.useEffect(() => {
    try {
      const stored = localStorage.getItem('chefSocial_sort');
      if (isSortOrder(stored)) setSortOrderState(stored);
    } catch { /* storage blocked */ }
  }, []);
  const setSortOrder = (order: SortOrder) => {
    setSortOrderState(order);
    try { localStorage.setItem('chefSocial_sort', order); } catch { /* storage blocked */ }
  };

  // Filtered and sorted once per change. Everything below - the grid, select
  // all, drag-select indices - works on this one list, so they always agree.
  const filteredRecipes = React.useMemo(() => {
    const matching = searchQuery.trim()
      ? inCategory.filter(r => matchesQuery(r, searchQuery, searchIndex.get(r)))
      : inCategory;
    return sortRecipes(matching, sortOrder, lang === 'nl' ? 'nl' : 'en');
  }, [inCategory, searchQuery, searchIndex, sortOrder, lang]);

  return (
    <main className={styles.main}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <h1 className={styles.logo}>Chef<span className={styles.highlight}>Social</span></h1>

            {/* User Auth Area */}
            <div className={styles.authArea} ref={userMenuRef}>
              <button
                type="button"
                className={styles.langToggle}
                onClick={() => setLang(lang === 'nl' ? 'en' : 'nl')}
                title={t.switchLanguage}
                aria-label={t.switchLanguage}
              >
                {lang === 'nl' ? 'EN' : 'NL'}
              </button>
              {user ? (
                <>
                  <div
                    className={styles.userChip}
                    onClick={() => setUserMenuOpen(prev => !prev)}
                  >
                    {user.avatar_url && (
                      <img
                        src={user.avatar_url}
                        alt={user.name || t.user}
                        referrerPolicy="no-referrer"
                        className={styles.avatar}
                      />
                    )}
                    <span className={styles.userName}>
                      {user.name?.split(' ')[0] || t.user}
                    </span>
                  </div>
                  {userMenuOpen && (
                    <div className={styles.userMenu}>
                      <div className={styles.userMenuHeader}>
                        <div style={{ fontWeight: 600 }}>{user.name || t.user}</div>
                        <div style={{ fontSize: '0.75rem', opacity: 0.6 }}>{user.email}</div>
                      </div>
                      <div className={styles.userMenuDivider} />
                      <button className={styles.userMenuItem} onClick={() => { setUserMenuOpen(false); goTo('cookbook'); }}>
                        <span>📚</span> {t.myCookbook(savedRecipes.length)}
                      </button>
                      <button className={styles.userMenuItem} onClick={handleExportCookbook}>
                        <span>📥</span> {t.exportCookbook}
                      </button>
                      <button className={styles.userMenuItem} onClick={() => { setUserMenuOpen(false); handleExportPdf(savedRecipes, true); }}>
                        <span>📖</span> {t.cookbookPdf}
                      </button>
                      <button className={styles.userMenuItem} onClick={handleClearImportCache}>
                        <span>🔄</span> {t.resetImportCache}
                      </button>
                      <div className={styles.userMenuDivider} />
                      <button className={`${styles.userMenuItem} ${styles.userMenuLogout}`} onClick={handleLogout}>
                        <span>👋</span> {t.logOut}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <button
                  onClick={handleGoogleLogin}
                  disabled={authLoading}
                  className={`${styles.button} ${styles.signIn}`}
                  style={{
                    background: 'var(--primary-gradient)',
                    border: 'none',
                    borderRadius: '24px',
                    color: '#fff',
                    fontWeight: 600,
                    cursor: 'pointer',
                    boxShadow: '0 4px 15px rgba(255, 107, 53, 0.35)',
                    transition: 'transform 0.2s ease'
                  }}
                >
                  {authLoading ? t.signingIn : t.signIn}
                </button>
              )}
            </div>
          </div>

          {/* NAVIGATION BUTTONS */}
          <nav className={`${styles.navButtons} ${typing ? styles.navHidden : ''}`}>
            {([
              ['home', t.newRecipe, view === 'home'],
              ['cookbook', t.cookbookNav, view === 'cookbook' || (view === 'details' && detailsFrom.current === 'cookbook')],
              ['plan', t.planNav, view === 'plan' || (view === 'details' && detailsFrom.current === 'plan')],
              ['shopping', t.shoppingNav, view === 'shopping'],
              ['suggest', t.whatToCook, view === 'suggest' || (view === 'details' && detailsFrom.current === 'suggest')],
            ] as const).map(([target, label, active]) => {
              // "📚 Kookboek": the icon goes above the word on a phone.
              const space = label.indexOf(' ');
              return (
                <button
                  key={target}
                  onClick={() => goTo(target)}
                  className={styles.button}
                  aria-current={active ? 'page' : undefined}
                  style={{ background: active ? 'var(--primary-gradient)' : 'rgba(255,255,255,0.1)', opacity: active ? 1 : 0.7 }}
                >
                  <span className={styles.navIcon} aria-hidden="true">{label.slice(0, space)}</span>
                  <span>{label.slice(space + 1)}</span>
                </button>
              );
            })}
          </nav>
        </header>

        <div className={styles.mainContent}>

          {/* Errors and the share-link toast render on every view: shares can
              be started from the cookbook too, where they used to be invisible. */}
          {!online && <p className={styles.serverHint} role="status">{t.offline}</p>}
          {pendingSync.length > 0 && (
            <div className={styles.syncWarning}>
              <span>⚠️ {t.pendingSyncWarning(pendingSync.length)}</span>
              <button
                type="button"
                className={styles.button}
                style={{ whiteSpace: 'nowrap', padding: '0.4rem 0.9rem', fontSize: '0.82rem' }}
                disabled={syncing || !user}
                onClick={() => user && retryPendingSync(user.id)}
              >
                {syncing ? t.syncing : user ? t.retrySync : t.signInToSync}
              </button>
            </div>
          )}

          {error && <div className={styles.error}>{localizeError(error, lang)}{/youtu\.?be/i.test(url) && <><br /><small style={{ opacity: 0.8 }}>{t.youtubeTip}</small></>}</div>}

          {shareLink && (
            <div className={styles.shareToast}>
              <input ref={shareLinkRef} readOnly value={shareLink} onClick={e => (e.target as HTMLInputElement).select()} className={styles.shareLinkInput} />
              <button onClick={() => copyShareLink(shareLink)} className={styles.button} style={{ whiteSpace: 'nowrap', padding: '0.35rem 0.8rem', fontSize: '0.82rem' }}>
                {shareCopied ? t.copied : t.copy}
              </button>
              <button onClick={() => { setShareLink(null); setShareCopied(false); }} className={styles.iconButton} style={{ opacity: 0.5, padding: '0 0.25rem' }}>×</button>
            </div>
          )}

          {/* VIEW: HOME (Extraction) */}
          {(view === 'home' || view === 'details') && (
            <>
              {view === 'home' && (
                <form onSubmit={handleExtract} className={styles.form}>
                  <div className={styles.inputWrap}>
                    <input
                      ref={urlInputRef}
                      type="url"
                      inputMode="url"
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t.urlPlaceholder}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      className={styles.input}
                      required
                    />
                    {url && (
                      <button
                        type="button"
                        className={styles.clearButton}
                        aria-label={t.clearLink}
                        title={t.clear}
                        onClick={() => { setUrl(''); urlInputRef.current?.focus(); }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <button type="submit" disabled={loading} className={styles.button}>
                    {loading ? (backendStatus === 'waking' ? t.wakingServer : t.extracting) : t.getRecipe}
                  </button>
                </form>
              )}
              {view === 'home' && !recipe && !collectionVideos && online && backendStatus === 'waking' && (
                <p className={styles.serverHint} role="status">{t.serverWakingHint}</p>
              )}
              {view === 'home' && !recipe && !collectionVideos && online && backendStatus === 'down' && (
                <p className={styles.serverHint} role="status">{t.serverDownHint}</p>
              )}

              {view === 'home' && !recipe && !collectionVideos && importProgress.status !== 'running' && (
                <MoreWays
                  busy={loading}
                  signedIn={!!user}
                  onLink={link => { setUrl(link); void extractLink(link); }}
                  onLinks={reviewLinks}
                  onText={text => void extractText({ text })}
                  onScan={photos => void scanRecipe(photos)}
                />
              )}

              {/* Collection detected UI */}
              {collectionVideos && importProgress.status !== 'running' && (
                <div className={styles.recipeCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <h2 style={{ margin: 0 }}>📚 {collectionTitle}</h2>
                    <button onClick={() => { setCollectionVideos(null); setCollectionTitle(null); setSelectedVideoIds(new Set()); }} className={styles.iconButton} style={{ opacity: 0.6 }}>×</button>
                  </div>

                  {classifying ? (
                    <p style={{ opacity: 0.6, margin: '1rem 0' }}>{t.checkingRecipes}</p>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0.75rem 0 0.5rem' }}>
                        <span style={{ opacity: 0.7, fontSize: '0.85rem' }}>
                          {t.selectedOf(selectedVideoIds.size, collectionVideos.length)}
                        </span>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button onClick={() => setSelectedVideoIds(new Set(collectionVideos.filter(v => !importedVideoIds.has(v.video_id ?? v.url) && !failedVideoIds.has(v.video_id ?? v.url)).map(v => v.video_id ?? v.url)))} style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: '0.8rem', padding: 0 }}>{t.all}</button>
                          <span style={{ opacity: 0.4 }}>|</span>
                          <button onClick={() => setSelectedVideoIds(new Set())} style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: '0.8rem', padding: 0 }}>{t.none}</button>
                        </div>
                      </div>

                      <div style={{ maxHeight: '280px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '1rem' }}>
                        {collectionVideos.map((v, i) => {
                          const key = v.video_id ?? v.url;
                          const alreadyImported = importedVideoIds.has(key);
                          const failedBefore = !alreadyImported && failedVideoIds.has(key);
                          const unavailable = alreadyImported || failedBefore;
                          const checked = selectedVideoIds.has(key);
                          return (
                            <label key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.4rem 0.6rem', borderRadius: '8px', background: checked ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)', cursor: unavailable ? 'default' : 'pointer', opacity: unavailable ? 0.35 : checked ? 1 : 0.5 }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={unavailable}
                                onChange={() => {
                                  if (unavailable) return;
                                  setSelectedVideoIds(prev => {
                                    const next = new Set(prev);
                                    checked ? next.delete(key) : next.add(key);
                                    return next;
                                  });
                                }}
                                style={{ accentColor: '#FF6B35', width: '16px', height: '16px', flexShrink: 0 }}
                              />
                              <span style={{ fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                                {v.title || t.video(i + 1)}
                              </span>
                              {alreadyImported && (
                                <span style={{ fontSize: '0.75rem', opacity: 0.6, flexShrink: 0 }}>{t.alreadySaved}</span>
                              )}
                              {failedBefore && (
                                <span style={{ fontSize: '0.75rem', opacity: 0.6, flexShrink: 0 }}>{t.noRecipeFound}</span>
                              )}
                            </label>
                          );
                        })}
                      </div>

                      <button onClick={handleImportCollection} className={styles.saveButton} style={{ margin: 0 }} disabled={selectedVideoIds.size === 0}>
                        {t.importN(selectedVideoIds.size)}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Resume banner for an import interrupted by a refresh/close */}
              {resumable && importProgress.status === 'idle' && (
                <div className={styles.recipeCard} style={{ textAlign: 'center' }}>
                  <h3 style={{ marginBottom: '0.5rem' }}>{t.unfinishedImport}</h3>
                  <p style={{ opacity: 0.7, fontSize: '0.9rem', marginBottom: '1rem' }}>
                    {t.leftFromLastImport(resumable.remaining.length)}
                  </p>
                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                    <button onClick={handleResumeImport} className={styles.button}>{t.resume}</button>
                    <button onClick={dismissImport} className={styles.iconButton} style={{ opacity: 0.6 }}>{t.discard}</button>
                  </div>
                </div>
              )}

              {/* Collection import progress */}
              {importProgress.status !== 'idle' && importProgress.total > 0 && (() => {
                const settled = importProgress.done + importProgress.failed + importProgress.skipped;
                const pct = Math.round((settled / importProgress.total) * 100);
                const running = importProgress.status === 'running';
                return (
                  <div className={styles.recipeCard} style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>
                      {running ? '⏳' : importProgress.status === 'finished' ? '✅' : importProgress.status === 'paused' ? '🚦' : '⏸️'}
                    </div>
                    <h3 style={{ marginBottom: '0.5rem' }}>
                      {running
                        ? t.importing(settled, importProgress.total)
                        : importProgress.status === 'finished'
                          ? t.importComplete
                          : importProgress.status === 'paused'
                            ? t.importPaused
                            : t.importStopped}
                    </h3>

                    {importProgress.stopReason && (
                      <p style={{
                        margin: '0 0 0.75rem', fontSize: '0.85rem', lineHeight: 1.5,
                        background: 'rgba(255,193,7,0.12)', border: '1px solid rgba(255,193,7,0.35)',
                        borderRadius: '10px', padding: '0.6rem 0.8rem', textAlign: 'left'
                      }}>
                        {localizeError(importProgress.stopReason, lang)}
                        {resumable && t.stillQueued(resumable.remaining.length)}
                      </p>
                    )}

                    <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: '8px', overflow: 'hidden', margin: '1rem 0' }}>
                      <div style={{
                        height: '8px',
                        background: 'var(--primary-gradient)',
                        width: `${pct}%`,
                        transition: 'width 0.3s ease',
                      }} />
                    </div>

                    <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', fontSize: '0.85rem', opacity: 0.75, marginBottom: '0.75rem' }}>
                      <span>✅ {t.savedCount(importProgress.done)}</span>
                      {importProgress.skipped > 0 && <span>⏭️ {t.skippedCount(importProgress.skipped)}</span>}
                      {importProgress.failed > 0 && <span>⚠️ {t.failedCount(importProgress.failed)}</span>}
                    </div>

                    {running && (
                      <>
                        <p style={{ opacity: 0.6, fontSize: '0.82rem', marginBottom: '0.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {importProgress.currentTitle ?? t.starting}
                        </p>
                        <p style={{ opacity: 0.5, fontSize: '0.78rem', marginBottom: '1rem' }}>
                          {t.keepTabOpen}
                        </p>
                      </>
                    )}

                    {importProgress.errors.length > 0 && (
                      <details style={{ textAlign: 'left', margin: '0 0 1rem', fontSize: '0.8rem', opacity: 0.7 }}>
                        <summary style={{ cursor: 'pointer' }}>{t.showProblems(importProgress.errors.length)}</summary>
                        <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem' }}>
                          {importProgress.errors.map((e, i) => (
                            <li key={i}>{e.title} — {localizeError(e.reason, lang)}</li>
                          ))}
                        </ul>
                      </details>
                    )}

                    {running ? (
                      <button onClick={cancelImport} className={styles.iconButton} style={{ opacity: 0.6 }}>
                        {t.cancelImport}
                      </button>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                        {(importProgress.status === 'cancelled' || importProgress.status === 'paused') && resumable && (
                          <button onClick={handleResumeImport} className={styles.button}>{t.resume}</button>
                        )}
                        <button onClick={dismissImport} className={styles.iconButton} style={{ opacity: 0.6 }}>{t.dismiss}</button>
                      </div>
                    )}
                  </div>
                );
              })()}

              {recipe && (
                <div className={styles.recipeCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '0.5rem' }}>
                    <h2 className={styles.recipeTitle} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{shownRecipe?.title}</h2>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 0, maxWidth: '60%' }}>
                      {!editing && (
                        <button onClick={() => setEditing(true)} className={styles.iconButton} title={t.editRecipe} aria-label={t.editRecipe}>✏️</button>
                      )}
                      <button onClick={handlePrint} className={styles.iconButton} title={t.saveAsPdf}>🖨️</button>
                      <button onClick={() => recipe && handleShare([recipe])} disabled={shareLoading} className={styles.iconButton} title={t.shareRecipe}>🔗</button>
                      <button onClick={handleDelete} className={styles.iconButton} title={t.deleteRecipe} style={{ color: '#ff6b6b' }}>🗑️</button>
                      <button onClick={closeRecipe} className={styles.iconButton} style={{ opacity: 0.6 }}>×</button>
                    </div>
                  </div>
                  {!editing && autoSaved && isSameRecipe(autoSaved, recipe) && savedRecipes.some(r => isSameRecipe(r, recipe)) && (
                    <p className={styles.autoSaved} role="status">
                      {t.autoSaved}
                      {(!user || recipe.id) && (
                        <button type="button" onClick={() => { setAutoSaved(null); void saveRecipe(recipe); }}>{t.undo}</button>
                      )}
                    </p>
                  )}
                  {!editing && autoSaved && autoSavedDouble && isSameRecipe(autoSaved, recipe) && savedRecipes.some(r => isSameRecipe(r, autoSavedDouble)) && (
                    <p className={styles.checkNote} role="status">{t.looksLike(autoSavedDouble.title)}</p>
                  )}
                  {!editing && unclear && unclear.of.title === recipe.title && (
                    <p className={styles.checkNote} role="status">{t.scanUnclear} <b>{unclear.words.join(' · ')}</b></p>
                  )}
                  {editing ? (
                    <RecipeEditor recipe={shownRecipe ?? recipe} onSave={handleSaveEdit} onCancel={() => setEditing(false)} />
                  ) : (
                  <>
                  <p className={styles.recipeDesc}>{shownRecipe?.description}</p>
                  {translating && <p className={styles.serverHint} role="status">{t.translating}</p>}
                  {translateError && !translating && <p className={styles.serverHint} role="status">{t.translateFailed}</p>}
                  {recipe.source_url && isWebUrl(recipe.source_url) && (
                    <a
                      href={recipe.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ display: 'inline-block', fontSize: '0.85rem', opacity: 0.7, color: 'inherit', marginBottom: '0.5rem' }}
                    >
                      ↗ {t.viewOriginal} ({new URL(recipe.source_url).hostname.replace(/^www\./, '')})
                    </a>
                  )}

                  {/* Tags */}
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '10px 0' }}>
                    {labelValues(recipe).map(tag => (
                      <span key={tag} style={{ background: 'rgba(255,255,255,0.2)', padding: '4px 10px', borderRadius: '12px', fontSize: '0.8rem' }}>
                        {labelText(tag, lang)}
                      </span>
                    ))}
                  </div>

                  <div className={styles.metaGrid}>
                    <div className={styles.metaItem}>⏱ {shownRecipe?.prep_time || '--'}</div>
                    <div className={styles.metaItem}>🔥 {shownRecipe?.cook_time || '--'}</div>
                    <div className={styles.metaItem}>👥 {displayRecipe?.servings || '--'}</div>
                  </div>
                  {recipe && hasCurrentNutrition(recipe) && recipe.nutrition ? (
                    <p className={styles.nutritionLine}>
                      {t.nutritionEstimate(recipe.nutrition.kcal, recipe.nutrition.protein, recipe.nutrition.carbs, recipe.nutrition.fat)}{' '}
                      <span>
                        {t.perServing} ({!baseServings && recipe.nutrition.servings
                          ? t.nutritionAssumed(recipe.nutrition.servings)
                          : t.nutritionNote})
                      </span>
                    </p>
                  ) : estimatingNutrition ? (
                    <p className={styles.nutritionLine}><span>{t.estimatingNutrition}</span></p>
                  ) : null}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between', margin: '0 0 1rem' }}>
                    <ServingsStepper base={baseServings} value={servingsTarget} onChange={setServingsTarget} />
                    <button
                      type="button"
                      className={styles.iconButton}
                      style={{ width: 'auto', padding: '0 0.9rem', fontSize: '0.9rem', borderRadius: 22 }}
                      onClick={() => (onShoppingList ? goTo('shopping') : addToShopping([shownRecipe ?? recipe], scaleFactor))}
                    >
                      {onShoppingList ? t.onShoppingList : t.addToShopping}
                    </button>
                    {savedRecipes.some(r => isSameRecipe(r, recipe)) && (
                      <select
                        className={styles.sortSelect}
                        style={{ flex: '1 0 auto', width: 'auto', maxWidth: '100%' }}
                        value=""
                        aria-label={t.addToPlan.replace(/^\S+\s*/, '')}
                        onChange={e => { if (e.target.value) planOpenRecipe(e.target.value); }}
                      >
                        <option value="">{plannedDay ? t.addedToPlan(dayLabel(plannedDay, lang)) : t.addToPlan}</option>
                        {Array.from({ length: 14 }, (_, i) => addDays(toDay(new Date()), i)).map(day => (
                          <option key={day} value={day}>{dayLabel(day, lang)}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className={styles.splitSection}>
                    <div className={styles.ingredients}>
                      <h3>{t.ingredients}</h3>
                      {Object.entries(
                        (displayRecipe ?? shownRecipe ?? recipe).ingredients.reduce((acc, ing) => {
                          const group = ing.group || 'Main';
                          if (!acc[group]) acc[group] = [];
                          acc[group].push(ing);
                          return acc;
                        }, {} as Record<string, Recipe['ingredients']>)
                      ).map(([group, items]) => (
                        <div key={group} style={{ marginBottom: '1rem' }}>
                          <h4 style={{ margin: '0.5rem 0', color: '#FF8E53', fontSize: '0.95rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                            {labelText(group, lang)}
                          </h4>
                          <ul>
                            {items.map((ing, i) => (
                              <li key={i}>
                                <b>{displayQuantity(ing, lang)}</b> {ing.item}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                    <div className={styles.instructions}>
                      <h3>{t.instructions}</h3>
                      {(displayRecipe ?? shownRecipe ?? recipe).instructions.length > 0 && (
                        <button type="button" className={styles.cookButton} onClick={() => setCooking(true)}>
                          {t.startCooking}
                        </button>
                      )}
                      <ol>
                        {(displayRecipe ?? shownRecipe ?? recipe).instructions.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  </div>

                  {cooking && (
                    <CookingMode recipe={displayRecipe ?? shownRecipe ?? recipe} onClose={() => setCooking(false)} />
                  )}

                  <button onClick={() => saveRecipe(recipe)} disabled={savedRecipes.some(r => isSameRecipe(r, recipe))} className={styles.saveButton}>
                    {savedRecipes.some(r => isSameRecipe(r, recipe)) ? t.savedToCookbook : t.saveToCookbook}
                  </button>
                  </>
                  )}
                </div>
              )}
            </>
          )}

          {/* VIEW: SUGGEST ("what am I feeling like?") */}
          {view === 'suggest' && (
            <div className={styles.cookbookSection}>
              <div className={styles.modeToggle} role="tablist">
                <button type="button" role="tab" aria-selected={suggestMode === 'mood'}
                  className={suggestMode === 'mood' ? styles.modeActive : ''} onClick={() => setSuggestMode('mood')}>
                  ✨ {t.modeMood}
                </button>
                <button type="button" role="tab" aria-selected={suggestMode === 'pantry'}
                  className={suggestMode === 'pantry' ? styles.modeActive : ''} onClick={() => setSuggestMode('pantry')}>
                  🧺 {t.modePantry}
                </button>
              </div>

              {suggestMode === 'pantry' && (
                <>
                  <div className={styles.recipeCard}>
                    <h2 style={{ margin: 0 }}>{t.pantryTitle}</h2>
                    <p style={{ opacity: 0.65, fontSize: '0.88rem', margin: '0.35rem 0 1rem' }}>{t.pantryExplainer}</p>
                    <textarea
                      className={styles.pantryInput}
                      rows={3}
                      placeholder={t.pantryPlaceholder}
                      value={pantryText}
                      onChange={e => setPantryText(e.target.value)}
                    />
                    <button type="button" className={extras.secondary} style={{ marginTop: '0.75rem' }} disabled={creating || !pantryText.trim()} onClick={() => void createRecipe('pantry')}>
                      {creating ? t.creating : t.createFromPantry}
                    </button>
                    {suggestError && <p className={styles.error} role="alert">{localizeError(suggestError, lang)}</p>}
                    {savedRecipes.length === 0 && (
                      <p style={{ opacity: 0.6, fontSize: '0.88rem', marginTop: '1rem' }}>{t.saveFirst}</p>
                    )}
                  </div>
                  {pantryText.trim() && savedRecipes.length > 0 && pantryResults.length === 0 && (
                    <p style={{ opacity: 0.6, width: '100%', textAlign: 'center', padding: '2rem' }}>{t.pantryNothing}</p>
                  )}
                  <div className={styles.cookbookGrid}>
                    {pantryResults.map(({ recipe: match, have, missing }) => {
                      const key = recipeKey(match);
                      const thumb = thumbnailSrc(match);
                      return (
                        <div
                          key={key}
                          className={styles.cookbookItem}
                          onClick={() => {
                        openRecipe(match, 'suggest');
                          }}
                        >
                          <div className={styles.cookbookImage}>
                            {thumb ? (
                              <img src={thumb} loading="lazy" decoding="async" alt={match.title} referrerPolicy="no-referrer"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                  const siblingSpan = e.currentTarget.nextElementSibling as HTMLElement;
                                  if (siblingSpan) siblingSpan.style.display = 'block';
                                }} />
                            ) : null}
                            <span style={{ fontSize: '2rem', display: thumb ? 'none' : 'block' }}>🍳</span>
                          </div>
                          <div className={styles.cookbookContent}>
                            <h4>{localized(match, lang).title}</h4>
                            <p className={styles.suggestReason}>
                              {missing.length === 0
                                ? t.pantryAll
                                : t.pantryHave(have.length, have.length + missing.length)}
                            </p>
                            {missing.length > 0 && (
                              <p className={styles.pantryMissing}>
                                {t.pantryMissing} {missing.slice(0, 4).map(i => (i.item || '').split(/[,(]/)[0].trim()).join(', ')}{missing.length > 4 ? ` +${missing.length - 4}` : ''}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {suggestMode === 'mood' && (<>
              <div className={styles.recipeCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                  <h2 style={{ margin: 0 }}>{t.feelingLike}</h2>
                  {(selectedMoods.size > 0 || moodText || hasSuggested) && (
                    <button type="button" onClick={clearMood} className={styles.textButton}>
                      {t.reset}
                    </button>
                  )}
                </div>
                <p style={{ opacity: 0.65, fontSize: '0.88rem', margin: '0.35rem 0 1rem' }}>
                  {t.suggestExplainer(savedRecipes.length)}
                </p>

                <div className={styles.filterContainer} style={{ paddingBottom: '0.6rem', marginBottom: '0.6rem' }}>
                  {MOOD_CHIPS.map(chip => (
                    <button
                      key={chip}
                      type="button"
                      className={`${styles.filterChip} ${selectedMoods.has(chip) ? styles.filterChipActive : ''}`}
                      onClick={() => setSelectedMoods(prev => {
                        const next = new Set(prev);
                        if (next.has(chip)) next.delete(chip); else next.add(chip);
                        return next;
                      })}
                    >
                      {labelText(chip, lang)}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleSuggest} className={styles.form}>
                  <div className={styles.inputWrap}>
                    <input
                      ref={moodInputRef}
                      type="text"
                      placeholder={t.moodPlaceholder}
                      value={moodText}
                      onChange={(e) => setMoodText(e.target.value)}
                      className={styles.input}
                    />
                    {moodText && (
                      <button
                        type="button"
                        className={styles.clearButton}
                        aria-label={t.clear}
                        title={t.clear}
                        onClick={() => { setMoodText(''); moodInputRef.current?.focus(); }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <button type="submit" className={styles.button} disabled={suggestLoading || savedRecipes.length === 0}>
                    {suggestLoading ? t.thinking : t.fromCookbook}
                  </button>
                  <button type="button" className={extras.secondary} disabled={creating || suggestLoading} onClick={() => void createRecipe('mood')}>
                    {creating ? t.creating : t.createNew}
                  </button>
                </form>

                {savedRecipes.length === 0 && (
                  <p style={{ opacity: 0.6, fontSize: '0.88rem', marginTop: '1rem' }}>
                    {t.saveFirst}
                  </p>
                )}
              </div>

              {suggestError && <div className={styles.error} style={{ marginBottom: '1rem' }}>{localizeError(suggestError, lang)}</div>}

              {suggestIntro && !suggestLoading && (
                <p style={{ opacity: 0.85, margin: '0 0 1rem', fontSize: '0.95rem' }}>{suggestIntro}</p>
              )}

              {suggestConsidered && suggestConsidered.considered < suggestConsidered.total && !suggestLoading && (
                <p style={{ opacity: 0.5, margin: '-0.5rem 0 1rem', fontSize: '0.78rem' }}>
                  {t.considered(suggestConsidered.considered, suggestConsidered.total)}
                </p>
              )}

              <div className={styles.cookbookGrid}>
                {suggestions.map(({ recipe: suggested, reason }) => {
                  const key = recipeKey(suggested);
                  const thumb = thumbnailSrc(suggested);
                  return (
                    <div
                      key={key}
                      className={styles.cookbookItem}
                      onClick={() => {
                        openRecipe(suggested, 'suggest');
                      }}
                    >
                      <div className={styles.cookbookImage}>
                        {thumb ? (
                          <img
                            src={thumb}
                            loading="lazy"
                            decoding="async"
                            fetchPriority="low"
                            alt={suggested.title}
                            referrerPolicy="no-referrer"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const siblingSpan = e.currentTarget.nextElementSibling as HTMLElement;
                              if (siblingSpan) siblingSpan.style.display = 'block';
                            }}
                          />
                        ) : null}
                        <span style={{ fontSize: '2rem', display: thumb ? 'none' : 'block' }}>🍳</span>
                      </div>
                      <div className={styles.cookbookContent}>
                        <h4>{localized(suggested, lang).title}</h4>
                        {reason && <p className={styles.suggestReason}>{reason}</p>}
                        <div className={styles.tagsRow}>
                          {labelValues(suggested).slice(0, 3).map(tag => (
                            <span key={tag}>{labelText(tag, lang)}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {hasSuggested && !suggestLoading && !suggestError && suggestions.length === 0 && savedRecipes.length > 0 && (
                <p style={{ opacity: 0.6, width: '100%', textAlign: 'center', padding: '2rem' }}>
                  {t.nothingFits}
                </p>
              )}
              </>)}
            </div>
          )}

          {/* VIEW: WEEK MENU */}
          {view === 'plan' && (
            <WeekPlanView
              plan={plan}
              recipes={savedRecipes}
              onChange={setPlan}
              week={planWeek}
              onWeek={setPlanWeek}
              onOpen={(r, people) => {
                plannedPeople.current = people;
                openRecipe(r, 'plan');
              }}
              onShop={planToShopping}
            />
          )}

          {/* VIEW: COOKBOOK */}
          {view === 'shopping' && (
            <ShoppingListView
              list={shoppingList}
              onToggle={key => setShoppingList(prev => toggleChecked(prev, key))}
              onRemoveRecipe={key => setShoppingList(prev => removeEntry(prev, key))}
              onUncheckAll={() => setShoppingList(prev => ({ ...prev, checked: [] }))}
              onClear={() => setShoppingList(EMPTY_LIST)}
              onAddExtra={text => setShoppingList(prev => addExtra(prev, text))}
              onRemoveExtra={key => setShoppingList(prev => removeExtra(prev, key))}
            />
          )}

          {view === 'cookbook' && (
            <div className={styles.cookbookSection}>
              <div className={styles.cookbookHeader}>
                <h2>{t.myCookbook(savedRecipes.length)}</h2>
                <div className={styles.cookbookTools}>
                  <div className={styles.searchWrap}>
                    <input
                      ref={searchInputRef}
                      type="text"
                      placeholder={t.searchPlaceholder}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className={styles.searchInput}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className={styles.clearButton}
                        aria-label={t.clearSearch}
                        title={t.clear}
                        onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <select
                    value={sortOrder}
                    onChange={(e) => { if (isSortOrder(e.target.value)) setSortOrder(e.target.value); }}
                    className={styles.sortSelect}
                    aria-label={t.sortLabel}
                    title={t.sortLabel}
                  >
                    <option value="newest">{t.sortNewest}</option>
                    <option value="oldest">{t.sortOldest}</option>
                    <option value="az">{t.sortAz}</option>
                    <option value="za">{t.sortZa}</option>
                    <option value="quickest">{t.sortQuickest}</option>
                  </select>
                  {shoppingList.entries.length > 0 && (
                    <button onClick={() => goTo('shopping')} className={`${styles.button} ${styles.toolButton}`}>
                      {t.shoppingButton(shoppingList.entries.length)}
                    </button>
                  )}
                  <button
                    onClick={() => { setSelectMode(p => !p); setBulkSelected(new Set()); anchorRef.current = null; }}
                    className={`${styles.button} ${styles.toolButton}`}
                    style={selectMode ? { background: 'var(--primary-gradient)' } : undefined}
                  >
                    {selectMode ? t.cancel : t.select}
                  </button>
                  {selectMode && (
                    <button
                      onClick={() => {
                        const allIds = new Set(filteredRecipes.map(recipeKey));
                        const allSelected = filteredRecipes.every(r => bulkSelected.has(recipeKey(r)));
                        setBulkSelected(allSelected ? new Set() : allIds);
                      }}
                      className={`${styles.button} ${styles.toolButton}`}
                    >
                      {filteredRecipes.every(r => bulkSelected.has(recipeKey(r))) ? t.deselectAll : t.selectAll}
                    </button>
                  )}
                </div>
              </div>

              {/* Bulk action bar. Sits above the grid and sticks to the top of
                  the viewport: below the grid it was unreachable without
                  scrolling past every recipe in the cookbook. */}
              {/* Rendered for the whole of select mode, not just once something is
                  picked. It used to appear on the first selection, which pushed
                  the grid down mid-drag - the cards moved out from under the
                  finger and the rest of the run selected nothing. */}
              {selectMode && (
                <div className={styles.bulkBar}>
                  <span className={styles.bulkCount}>
                    {bulkSelected.size > 0
                      ? t.nSelected(bulkSelected.size)
                      : t.selectHint}
                  </span>
                  <div className={styles.bulkActions}>
                    <button
                      onClick={() => handleExportPdf(savedRecipes.filter(r => bulkSelected.has(recipeKey(r))), false)}
                      className={`${styles.button} ${styles.bulkButton}`}
                      disabled={bulkSelected.size === 0}
                      title={t.exportPdfTitle}
                    >
                      🖨️ {t.export}<span className={styles.bulkLabel}> PDF</span>
                    </button>
                    <button
                      onClick={() => handleExportPdf(savedRecipes.filter(r => bulkSelected.has(recipeKey(r))), true)}
                      className={`${styles.button} ${styles.bulkButton}`}
                      disabled={bulkSelected.size === 0}
                      title={t.cookbookPdfTitle}
                    >
                      📖 {t.cookbook}<span className={styles.bulkLabel}> PDF</span>
                    </button>
                    <button
                      onClick={() => {
                        addToShopping(savedRecipes.filter(r => bulkSelected.has(recipeKey(r))).map(r => localized(r, lang)));
                        setSelectMode(false); setBulkSelected(new Set());
                        openAtTop('shopping');
                      }}
                      className={`${styles.button} ${styles.bulkButton}`}
                      disabled={bulkSelected.size === 0}
                      title={t.addToShopping.replace(/^🛒\s*/, '')}
                    >
                      🛒<span className={styles.bulkLabel}> {t.shoppingShort}</span>
                    </button>
                    <button
                      onClick={() => {
                        const recipes = savedRecipes.filter(r => bulkSelected.has(recipeKey(r)));
                        handleShare(recipes).then(() => { setSelectMode(false); setBulkSelected(new Set()); });
                      }}
                      className={`${styles.button} ${styles.bulkButton} ${styles.bulkPrimary}`}
                      disabled={shareLoading || bulkSelected.size === 0}
                    >
                      🔗 {shareLoading ? t.creatingLink : t.share}
                    </button>
                  </div>
                </div>
              )}

              {savedRecipes.length > 1 && !selectMode && !searchQuery.trim() && (
                showDoubles
                  ? <DoublesView recipes={savedRecipes} onOpen={r => openRecipe(r, 'cookbook')} onRemove={r => void removeRecipe(r)} onClose={() => setShowDoubles(false)} />
                  : <button type="button" className={styles.textButton} style={{ alignSelf: 'flex-start', minHeight: 44, marginBottom: '0.75rem' }} onClick={() => setShowDoubles(true)}>🧹 {t.doubles}</button>
              )}

              {savedRecipes.length > 0 && (
                <CategoryPicker
                  meals={meals}
                  meal={meal}
                  onMeal={chooseMeal}
                  cuisines={cuisines}
                  cuisine={cuisine}
                  onCuisine={chooseCuisine}
                  extras={extraFacets}
                  chosen={extraLabels}
                  onToggleExtra={value => setExtraLabels(prev => (prev.includes(value) ? prev.filter(v => v !== value) : [...prev, value]))}
                  total={savedRecipes.length}
                  // Searching goes through everything, so the tiles make room.
                  compact={!!searchQuery.trim() || selectMode}
                />
              )}

              {cookbookError && (
                <div className={styles.error} style={{ marginBottom: '1rem' }}>{localizeError(cookbookError, lang)}</div>
              )}

              {/* Grid View */}
              <div
                className={`${styles.cookbookGrid} ${selectMode ? styles.selectModeGrid : ''}`}
                ref={gridRef}
                style={dragActive ? { touchAction: 'none', userSelect: 'none' } : undefined}
                onPointerDown={(e) => {
                  // Empty space between cards, mouse only: sweep a marquee.
                  if (!selectMode || e.pointerType === 'touch' || e.button !== 0) return;
                  if ((e.target as HTMLElement).closest('[data-recipe-idx]')) return;
                  beginDrag(e, 'marquee', -1, 'select', filteredRecipes.map(recipeKey));
                }}
              >
                {cookbookLoading && savedRecipes.length === 0 ? (
                  <p style={{ opacity: 0.6, width: '100%', textAlign: 'center', padding: '2rem' }}>
                    {t.loadingRecipes}
                  </p>
                ) : filteredRecipes.map((r, idx) => {
                  const key = recipeKey(r);
                  const thumb = thumbnailSrc(r);
                  const isSelected = bulkSelected.has(key);
                  return (
                    <div
                      key={key}
                      className={`${styles.cookbookItem} ${selectMode ? styles.selectable : ''}`}
                      data-recipe-idx={idx}
                      style={{ outline: isSelected ? '2px solid #FF6B35' : undefined, position: 'relative' }}
                      onPointerDown={(e) => {
                        if (!selectMode) return;
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        beginDrag(e, 'paint', idx, isSelected ? 'deselect' : 'select', filteredRecipes.map(recipeKey));
                      }}
                      onClick={(e) => {
                        // A drag already did the selecting; the click that ends
                        // it must not toggle the card back.
                        if (didDragRef.current) { didDragRef.current = false; return; }
                        if (selectMode) {
                          if (e.shiftKey && anchorRef.current !== null) {
                            const lo = Math.min(anchorRef.current, idx);
                            const hi = Math.max(anchorRef.current, idx);
                            setBulkSelected(prev => {
                              const n = new Set(prev);
                              for (let i = lo; i <= hi; i++) {
                                const k = recipeKey(filteredRecipes[i]);
                                if (k) n.add(k);
                              }
                              return n;
                            });
                            return;
                          }
                          anchorRef.current = idx;
                          setBulkSelected(prev => { const n = new Set(prev); isSelected ? n.delete(key) : n.add(key); return n; });
                        } else {
                          openRecipe(r, 'cookbook');
                        }
                      }}
                    >
                      {selectMode && (
                        <div style={{ position: 'absolute', top: 8, right: 8, zIndex: 2, width: 22, height: 22, borderRadius: '50%', background: isSelected ? '#FF6B35' : 'rgba(0,0,0,0.5)', border: '2px solid #FF6B35', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', color: '#fff' }}>
                          {isSelected ? '✓' : ''}
                        </div>
                      )}
                      <div className={styles.cookbookImage}>
                        {thumb ? (
                          <img
                            src={thumb}
                            loading="lazy"
                            decoding="async"
                            fetchPriority="low"
                            alt={r.title}
                            referrerPolicy="no-referrer"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const siblingSpan = e.currentTarget.nextElementSibling as HTMLElement;
                              if (siblingSpan) siblingSpan.style.display = 'block';
                            }}
                          />
                        ) : null}
                        <span style={{ fontSize: '2rem', display: thumb ? 'none' : 'block' }}>🍳</span>
                      </div>
                      <div className={styles.cookbookContent}>
                        <h4>{localized(r, lang).title}</h4>
                        <div className={styles.tagsRow}>
                          {labelValues(r).slice(0, 3).map(tag => (
                            <span key={tag}>{labelText(tag, lang)}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {!cookbookLoading && filteredRecipes.length === 0 && savedRecipes.length > 0 && (
                  <p style={{ opacity: 0.6, width: '100%', textAlign: 'center', padding: '2rem' }}>
                    {t.noMatch}
                  </p>
                )}
                {!cookbookLoading && savedRecipes.length === 0 && (
                  <p style={{ opacity: 0.6, width: '100%', textAlign: 'center', padding: '2rem' }}>
                    {t.noRecipesYet}
                  </p>
                )}
              </div>

              {marquee && (
                <div
                  className={styles.marquee}
                  style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }}
                />
              )}

            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export default function Home() {
  return <HomeContent />;
}
