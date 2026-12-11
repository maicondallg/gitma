import type { GraphRow } from '../lib/types';

export interface RowGeometry {
  upperLanes: number[];
  passingLanes: number[];
}

// The backend includes lanes that start, end or cross each row. The only
// lane that can end here is the commit's own lane, unless a parent reuses it.
export function visibleGeometry(row: GraphRow, previous?: GraphRow): RowGeometry {
  const upperLanes = previous
    ? previous.activeLanes.filter(lane => lane !== previous.lane || previous.parentLanes.includes(lane))
    : [row.lane];
  return { upperLanes, passingLanes: upperLanes.filter(lane => lane !== row.lane) };
}
