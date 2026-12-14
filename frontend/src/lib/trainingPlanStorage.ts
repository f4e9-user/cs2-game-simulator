import { ACTIONS } from './trainingPlan';

export function readPlan(sessionId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem('training-plan-' + sessionId) ?? '[]');
    return Array.isArray(parsed) && parsed.length <= 10 && parsed.every(id => ACTIONS.some(a => a.id === id)) ? parsed : [];
  } catch {
    return [];
  }
}

export function storePlan(sessionId: string, steps: string[]) {
  try {
    localStorage.setItem('training-plan-' + sessionId, JSON.stringify(steps));
    return true;
  } catch {
    return false;
  }
}
