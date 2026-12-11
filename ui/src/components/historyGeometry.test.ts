import { expect, it } from 'vitest';
import { visibleGeometry } from './historyGeometry';
import type { GraphRow } from '../lib/types';

function row(lane: number, activeLanes: number[], parentLanes: number[]): GraphRow {
  return { lane, activeLanes, parentLanes, connections: [], row: 0,
    commit: { oid: 'a', parents: [], author: '', subject: '', refs: [], timestamp: 0 } };
}

it('continues both sides of a merge across page boundaries', () => {
  const merge = row(0, [0, 1], [0, 1]);
  expect(visibleGeometry(merge)).toEqual({ upperLanes: [0], passingLanes: [] });
  const branch = row(1, [0, 1], [0]);
  expect(visibleGeometry(branch, merge)).toEqual({ upperLanes: [0, 1], passingLanes: [0] });
  expect(visibleGeometry(row(0, [0], []), branch)).toEqual({ upperLanes: [0], passingLanes: [] });
});

it('does not connect an independent root to the next branch', () => {
  expect(visibleGeometry(row(0, [0], []), row(0, [0], []))).toEqual({ upperLanes: [], passingLanes: [] });
});
