/** The seven active maps. The veto includes the decider even if it goes unplayed. */
export const MAP_POOL = ['Mirage', 'Inferno', 'Nuke', 'Ancient', 'Anubis', 'Overpass', 'Vertigo'] as const;

export interface MapProfile {
  coach: {
    name: string;
    /** Amateur sides delegate preparation and advice to a registered player. */
    byTeammate?: boolean;
    style: string;
    /** Scouting and mid-series adjustments, both on a 0–100 scale. */
    preparation: number;
    adaptation: number;
  };
  /** Frozen at registration, on a 0–100 scale. */
  proficiency: Record<string, number>;
}

export interface MapVeto {
  maps: string[];
  steps: { action: 'ban' | 'pick' | 'decider'; clubId?: string; mapName: string }[];
}

/** Rounds in the original fixture's team A / team B order. */
export interface PlayedMap {
  mapName: string;
  scoreA: number;
  scoreB: number;
}
