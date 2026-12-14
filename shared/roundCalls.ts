/** Scores are always from the player's perspective, before the indicated round. */
interface RoundSituation {
  mapName: string;
  round: number;
  teamScore: number;
  enemyScore: number;
  scenario: string;
  coachName: string;
  byTeammate?: boolean;
  recommendation: string;
}

/** The public view contains no seed, projected result or hidden player attributes. */
export interface RoundPreview extends RoundSituation {
  teamName: string;
  opponentName: string;
  advice: string;
  choices: { id: string; label: string; detail: string }[];
  quickId: string;
}

/** Saved per map. Delegated calls must not be attributed to the player in the press. */
export interface RoundCall extends RoundSituation {
  choice: string;
  followed: boolean;
  manual: boolean;
  roundWon: boolean;
  mapWon: boolean;
  finalTeamScore: number;
  finalEnemyScore: number;
}
