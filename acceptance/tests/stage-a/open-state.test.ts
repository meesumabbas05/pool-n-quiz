import { describe, expect, it } from 'vitest';
import { resolveOpenState, type ManualState, type QuizWindow } from '@quiz/shared';

const W1: QuizWindow = { id: 'W1', startAt: 1000, endAt: 2000 };
const W2: QuizWindow = { id: 'W2', startAt: 3000, endAt: 4000 };
const W3: QuizWindow = { id: 'W3', startAt: 3500, endAt: 5000 };
const WINDOWS = [W1, W2, W3];

const NO_MANUAL: ManualState = { state: null, until: null, setAt: null };
const manual = (state: 'open' | 'closed', setAt: number, until: number | null = null): ManualState => ({
  state,
  setAt,
  until,
});

const CLOSED_NONE = { open: false, windowId: null, source: 'none' };
const windowOpen = (id: string) => ({ open: true, windowId: id, source: 'window' });

describe('A4 resolveOpenState', () => {
  it('A4.1 no manual, before any window -> closed, none', () => {
    expect(resolveOpenState(NO_MANUAL, WINDOWS, 500)).toEqual(CLOSED_NONE);
  });

  it('A4.1 window start is inclusive (now 1000 -> W1)', () => {
    expect(resolveOpenState(NO_MANUAL, WINDOWS, 1000)).toEqual(windowOpen('W1'));
  });

  it('A4.1 window end is exclusive (now 2000 -> closed)', () => {
    expect(resolveOpenState(NO_MANUAL, WINDOWS, 2000)).toEqual(CLOSED_NONE);
  });

  it('A4.2 overlapping windows -> latest start wins (now 3600 -> W3)', () => {
    expect(resolveOpenState(NO_MANUAL, WINDOWS, 3600)).toEqual(windowOpen('W3'));
  });

  it('A4.2 equal starts -> lowest id wins', () => {
    const ws: QuizWindow[] = [
      { id: 'b', startAt: 100, endAt: 300 },
      { id: 'c', startAt: 100, endAt: 200 },
      { id: 'a', startAt: 100, endAt: 250 },
    ];
    expect(resolveOpenState(NO_MANUAL, ws, 150)).toEqual(windowOpen('a'));
  });

  it('A4.3 manual open (setAt 2100, no until) between windows -> open, manual, windowId null', () => {
    expect(resolveOpenState(manual('open', 2100), WINDOWS, 2500)).toEqual({
      open: true,
      windowId: null,
      source: 'manual',
    });
  });

  it('A4.3 manual open ends at next window start (now 3000 -> W2 via window)', () => {
    expect(resolveOpenState(manual('open', 2100), WINDOWS, 3000)).toEqual(windowOpen('W2'));
  });

  it('A4.4 manual closed during W1 -> closed, manual', () => {
    expect(resolveOpenState(manual('closed', 1200), WINDOWS, 1500)).toEqual({
      open: false,
      windowId: null,
      source: 'manual',
    });
  });

  it('A4.4 schedule resumes after manual closed (now 3100 -> W2)', () => {
    expect(resolveOpenState(manual('closed', 1200), WINDOWS, 3100)).toEqual(windowOpen('W2'));
  });

  it('A4.5 manual open with until 2600 -> open manual at 2599', () => {
    expect(resolveOpenState(manual('open', 2100, 2600), WINDOWS, 2599)).toEqual({
      open: true,
      windowId: null,
      source: 'manual',
    });
  });

  it('A4.5 manual open with until 2600 -> closed none at 2600', () => {
    expect(resolveOpenState(manual('open', 2100, 2600), WINDOWS, 2600)).toEqual(CLOSED_NONE);
  });

  it('A4.6 manual open set inside W1 -> open, manual, windowId W1', () => {
    expect(resolveOpenState(manual('open', 1100), WINDOWS, 1500)).toEqual({
      open: true,
      windowId: 'W1',
      source: 'manual',
    });
  });

  it('A4.7 manual with state null is ignored', () => {
    const m: ManualState = { state: null, until: null, setAt: 1200 };
    expect(resolveOpenState(m, WINDOWS, 1500)).toEqual(windowOpen('W1'));
    expect(resolveOpenState(m, WINDOWS, 2500)).toEqual(CLOSED_NONE);
    const m2: ManualState = { state: null, until: 9000, setAt: 2100 };
    expect(resolveOpenState(m2, WINDOWS, 2500)).toEqual(CLOSED_NONE);
  });

  it('A4.8 manual open with no future windows and no until stays open indefinitely', () => {
    expect(resolveOpenState(manual('open', 6000), WINDOWS, 1e12)).toEqual({
      open: true,
      windowId: null,
      source: 'manual',
    });
    expect(resolveOpenState(manual('open', 6000), [], 1e12)).toEqual({
      open: true,
      windowId: null,
      source: 'manual',
    });
  });

  it('A4.9 a window starting exactly at setAt does not end the override', () => {
    // setAt == W2.startAt; next strictly-later start is W3 (3500)
    expect(resolveOpenState(manual('closed', 3000), WINDOWS, 3100)).toEqual({
      open: false,
      windowId: null,
      source: 'manual',
    });
    // at W3 start the override ends; W2 and W3 both current -> W3
    expect(resolveOpenState(manual('closed', 3000), WINDOWS, 3500)).toEqual(windowOpen('W3'));
  });
});
