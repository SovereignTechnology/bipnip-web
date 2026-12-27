jest.mock('../../pgp', () => ({ signCleartextMessage: jest.fn() }));

jest.mock('../../i18n/Web', () => ({
  __esModule: true,
  default: { changeLanguage: jest.fn(), t: (key: string) => key, language: 'en' },
}));

jest.mock('../../utils/getHost', () => ({
  __esModule: true,
  default: () => 'localhost',
}));

jest.mock('../../services/System', () => ({
  systemClient: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    getSyncItem: jest.fn(),
  },
}));

import { Federation } from '../Federation.model';
import { setLiveCoordinators } from '../../utils/nostr';

function makeFederation(): Federation {
  Object.defineProperty(globalThis, 'location', {
    value: { protocol: 'http:' },
    configurable: true,
  });
  return new Federation('onion', { network: 'mainnet' } as never, 'http://localhost');
}

describe('Federation prototype-safe lookups', () => {
  it('getCoordinator / getLimits ignore Object.prototype keys', () => {
    const federation = makeFederation();
    const temple = federation.getCoordinator('temple');
    expect(temple).toBeDefined();
    expect(federation.getCoordinator('__proto__')).toBeUndefined();
    expect(federation.getCoordinator('constructor')).toBeUndefined();
    expect(federation.getLimits('__proto__')).toEqual({});
    temple!.limits = { max_order_size: 1 } as never;
    expect(federation.getLimits('temple')).toEqual({ max_order_size: 1 });
  });

  it('keys Nostr book events by pubkey:dTag so two coordinators cannot collide', () => {
    const first = 'aa'.repeat(32);
    const second = 'bb'.repeat(32);
    setLiveCoordinators([
      { shortAlias: 'first', nostrHexPubkey: first },
      { shortAlias: 'second', nostrHexPubkey: second },
    ]);
    let onevent: ((event: unknown) => void) | undefined;
    const federation = makeFederation();
    federation.roboPool = {
      subscribeBook: (_robosatsOnly: boolean, events: { onevent: (e: unknown) => void }) => {
        onevent = events.onevent;
      },
    } as unknown as Federation['roboPool'];
    federation.loadBookNostr(false);
    expect(onevent).toBeDefined();

    const event = (pubkey: string, status: string) => ({
      pubkey,
      tags: [
        ['d', '42'],
        ['s', status],
        ['network', 'mainnet'],
        ['f', 'USD'],
      ],
    });
    onevent!(event(first, 'pending'));
    onevent!(event(second, 'pending'));
    expect(federation.book[`${first}:42`]?.coordinatorShortAlias).toBe('first');
    expect(federation.book[`${second}:42`]?.coordinatorShortAlias).toBe('second');
    // A tombstone for one coordinator's d-tag leaves the other's order alone.
    onevent!(event(first, 'success'));
    expect(federation.book[`${first}:42`]).toBeUndefined();
    expect(federation.book[`${second}:42`]?.coordinatorShortAlias).toBe('second');
  });
});
