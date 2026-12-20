import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  GRIND_MAX,
  GRIND_MIN,
  newId,
  type BrewMethod,
  type Brew,
  type Coffee,
  type GrindEntry,
  type MachineProfile,
  type Recipe,
  type ShotNote,
  type Settings,
  type Store,
} from './schema'
import { load, requestPersistence, save } from './persist'

type Actions = {
  addCoffee: (data: Omit<Coffee, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'grind'>, initialGrind?: number) => Coffee
  updateCoffee: (id: string, patch: Partial<Coffee>) => void
  finishCoffee: (id: string) => void
  reactivateCoffee: (id: string) => void
  deleteCoffee: (id: string) => void
  setGrind: (coffeeId: string, method: BrewMethod, value: number, note?: string) => void
  updateGrindEntry: (coffeeId: string, method: BrewMethod, entryId: string, patch: Partial<GrindEntry>) => void
  deleteGrindEntry: (coffeeId: string, method: BrewMethod, entryId: string) => void
  setFilterRatio: (coffeeId: string, ratio: number | undefined) => void
  addBrew: (brew: Omit<Brew, 'id'>) => string
  updateBrew: (id: string, patch: Partial<Brew>) => void
  deleteBrew: (id: string) => void
  saveRecipe: (recipe: Recipe) => void
  deleteRecipe: (id: string) => void
  /** Crea o reemplaza un perfil de la cafetera. */
  saveProfile: (profile: MachineProfile) => void
  archiveProfile: (id: string) => void
  restoreProfile: (id: string) => void
  /** Crea o actualiza la nota de un shot. */
  saveShotNote: (note: Omit<ShotNote, 'updatedAt'>) => void
  updateSettings: (patch: Partial<Settings>) => void
  replaceStore: (next: Store) => void
}

const StoreContext = createContext<{ store: Store; actions: Actions } | null>(null)

const stamp = () => new Date().toISOString()
const clampGrind = (v: number) => Math.min(GRIND_MAX, Math.max(GRIND_MIN, Math.round(v)))
/** El historial se mantiene ordenado por fecha, más reciente primero. */
const sortHistory = (h: GrindEntry[]) => [...h].sort((a, b) => b.at.localeCompare(a.at))

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<Store>(() => load())
  const first = useRef(true)

  useEffect(() => {
    void requestPersistence()
  }, [])

  useEffect(() => {
    // El primer render solo refleja lo que ya está en disco.
    if (first.current) {
      first.current = false
      return
    }
    save(store)
  }, [store])

  const actions = useMemo<Actions>(() => {
    /** Aplica un cambio a un café y le refresca updatedAt. */
    const mapCoffee = (id: string, fn: (c: Coffee) => Coffee) =>
      setStore((s) => ({
        ...s,
        coffees: s.coffees.map((c) => (c.id === id ? { ...fn(c), updatedAt: stamp() } : c)),
      }))

    /** Reescribe un track de molienda recalculando `current` desde el historial. */
    const mapTrack = (id: string, method: BrewMethod, fn: (h: GrindEntry[]) => GrindEntry[]) =>
      mapCoffee(id, (c) => {
        const history = sortHistory(fn(c.grind[method]?.history ?? []))
        return {
          ...c,
          grind: { ...c.grind, [method]: { history, current: history[0]?.value ?? 0 } },
        }
      })

    return {
      addCoffee(data, initialGrind) {
        const t = stamp()
        const coffee: Coffee = {
          ...data,
          id: newId(),
          status: 'active',
          createdAt: t,
          updatedAt: t,
          grind:
            initialGrind === undefined
              ? {}
              : {
                  espresso: {
                    current: clampGrind(initialGrind),
                    history: [{ id: newId(), value: clampGrind(initialGrind), at: t, note: 'Setting inicial' }],
                  },
                },
        }
        setStore((s) => ({ ...s, coffees: [coffee, ...s.coffees] }))
        return coffee
      },

      updateCoffee: (id, patch) => mapCoffee(id, (c) => ({ ...c, ...patch })),
      finishCoffee: (id) => mapCoffee(id, (c) => ({ ...c, status: 'finished', finishedAt: stamp() })),
      reactivateCoffee: (id) => mapCoffee(id, (c) => ({ ...c, status: 'active', finishedAt: undefined })),
      deleteCoffee: (id) => setStore((s) => ({ ...s, coffees: s.coffees.filter((c) => c.id !== id) })),

      setGrind: (coffeeId, method, value, note) =>
        mapTrack(coffeeId, method, (h) => [
          { id: newId(), value: clampGrind(value), at: stamp(), note: note?.trim() || undefined },
          ...h,
        ]),

      updateGrindEntry: (coffeeId, method, entryId, patch) =>
        mapTrack(coffeeId, method, (h) =>
          h.map((e) =>
            e.id === entryId
              ? { ...e, ...patch, value: patch.value === undefined ? e.value : clampGrind(patch.value) }
              : e,
          ),
        ),

      deleteGrindEntry: (coffeeId, method, entryId) =>
        mapTrack(coffeeId, method, (h) => h.filter((e) => e.id !== entryId)),

      setFilterRatio: (coffeeId, ratio) => mapCoffee(coffeeId, (c) => ({ ...c, filterRatio: ratio })),

      addBrew(brew) {
        const id = newId()
        setStore((s) => ({ ...s, brews: [{ ...brew, id }, ...s.brews] }))
        return id
      },

      updateBrew: (id, patch) =>
        setStore((s) => ({ ...s, brews: s.brews.map((b) => (b.id === id ? { ...b, ...patch } : b)) })),

      deleteBrew: (id) => setStore((s) => ({ ...s, brews: s.brews.filter((b) => b.id !== id) })),

      saveRecipe: (recipe) =>
        setStore((s) => {
          const next = { ...recipe, updatedAt: stamp() }
          const exists = s.recipes.some((r) => r.id === recipe.id)
          return {
            ...s,
            recipes: exists ? s.recipes.map((r) => (r.id === recipe.id ? next : r)) : [...s.recipes, next],
          }
        }),

      deleteRecipe: (id) => setStore((s) => ({ ...s, recipes: s.recipes.filter((r) => r.id !== id) })),
      saveProfile: (profile) =>
        setStore((s) => {
          const next = { ...profile, updatedAt: stamp() }
          const exists = s.profiles.some((p) => p.id === profile.id)
          return {
            ...s,
            profiles: exists ? s.profiles.map((p) => (p.id === profile.id ? next : p)) : [...s.profiles, next],
          }
        }),

      archiveProfile: (id) =>
        setStore((s) => ({
          ...s,
          profiles: s.profiles.map((p) => (p.id === id ? { ...p, deletedAt: stamp(), updatedAt: stamp() } : p)),
        })),

      restoreProfile: (id) =>
        setStore((s) => {
          const target = s.profiles.find((p) => p.id === id)
          // Si otro perfil activo ya está vinculado a ese id de máquina, este
          // vuelve como perfil nuevo: dos vinculados al mismo se pisarían.
          const taken =
            !!target?.machineId &&
            s.profiles.some((p) => p.id !== id && !p.deletedAt && p.machineId === target.machineId)
          return {
            ...s,
            profiles: s.profiles.map((p) =>
              p.id === id
                ? { ...p, deletedAt: undefined, machineId: taken ? undefined : p.machineId, updatedAt: stamp() }
                : p,
            ),
          }
        }),

      saveShotNote: (note) =>
        setStore((s) => {
          const next = { ...note, updatedAt: stamp() }
          const exists = s.shotNotes.some((n) => n.id === note.id)
          return {
            ...s,
            shotNotes: exists ? s.shotNotes.map((n) => (n.id === note.id ? next : n)) : [...s.shotNotes, next],
          }
        }),

      updateSettings: (patch) => setStore((s) => ({ ...s, settings: { ...s.settings, ...patch } })),
      replaceStore: (next) => setStore(next),
    }
  }, [])

  return <StoreContext.Provider value={{ store, actions }}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore fuera de StoreProvider')
  return ctx
}
