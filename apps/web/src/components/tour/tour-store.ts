import { create } from "zustand";

import { TOURS, writeTourOutcome, type TourId, type TourOutcome } from "@/lib/tours";

interface TourState {
  active: TourId | null;
  step: number;
  start: (id: TourId) => void;
  go: (step: number) => void;
  finish: (outcome: TourOutcome) => void;
}

export const useTourStore = create<TourState>((set, get) => ({
  active: null,
  step: 0,
  start: (id) => set({ active: id, step: 0 }),
  go: (step) => {
    const { active } = get();
    if (!active) return;
    const last = TOURS[active].steps.length - 1;
    if (step > last) get().finish("done");
    else set({ step: Math.max(0, step) });
  },
  finish: (outcome) => {
    const { active } = get();
    if (active) writeTourOutcome(active, outcome);
    set({ active: null, step: 0 });
  },
}));
