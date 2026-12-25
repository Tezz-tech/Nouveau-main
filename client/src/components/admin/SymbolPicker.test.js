import { describe, it, expect } from 'vitest';
import { matchSymbols } from './SymbolPicker.jsx';

const ALL = ['AUDUSD', 'BTCJPY', 'BTCUSD', 'EURUSD', 'WBTCUSD'];

describe('market picker', () => {
  it('shows everything until something is typed, then the closest first', () => {
    expect(matchSymbols(ALL, '')).toEqual(ALL);
    expect(matchSymbols(ALL, 'b')).toEqual(['BTCJPY', 'BTCUSD', 'WBTCUSD']);
    expect(matchSymbols(ALL, 'btc/usd')).toEqual(['BTCUSD', 'WBTCUSD']);
    expect(matchSymbols(ALL, 'zzz')).toEqual([]);
  });
});
