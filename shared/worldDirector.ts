/** Only verified, in-game facts are shared with the client. Newest first. */
export interface CareerMemory {
  id: string;
  round: number;
  kind: 'match' | 'person' | 'promise' | 'life';
  text: string;
  clubId?: string;
  personId?: string;
  milestone?: 'debut' | 'title' | 'major' | 'kept' | 'missed' | 'cancelled';
}

export interface WorldDecision {
  id: string;
  round: number;
  source: 'qwen' | 'local';
  kind: 'core' | 'rebuild' | 'academy';
  clubId: string;
  clubName: string;
  personId?: string;
  title: string;
  text: string;
}

export interface WorldDirectorState {
  settledRound?: number;
  memories: CareerMemory[];
  decisions: WorldDecision[];
  promise?: {
    round: number;
    dueRound: number;
    personId: string;
    personName: string;
    clubId: string;
    text: string;
  };
}
