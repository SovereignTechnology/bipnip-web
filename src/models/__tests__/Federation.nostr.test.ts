import { schnorr } from '@noble/curves/secp256k1.js';
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  matchFilter,
  type Event,
  type Filter,
} from 'nostr-tools';
import { setFederationPubkeys } from '../../services/RoboPool';
import {
  websocketClient,
  WebsocketState,
  type WebsocketConnection,
} from '../../services/__mocks__/Websocket';
import { setLiveCoordinators } from '../../utils/nostr';
import Federation from '../Federation.model';
import type { PublicOrder } from '../Book.model';
import type { Settings } from '../Settings.model';

jest.mock('../../i18n/Web', () => ({}));
jest.mock('../../pgp', () => ({}));
jest.mock('../../utils/getHost', () => ({
  __esModule: true,
  default: () => 'robosats.example',
}));
jest.mock('../../services/System', () => ({ systemClient: { setItem: jest.fn() } }));

const keys = [generateSecretKey(), generateSecretKey()];
const [first, second] = keys.map((key) => getPublicKey(key));
const now = Math.floor(Date.now() / 1000);

const sign = (key: Uint8Array, kind: number, age: number, tags: string[][]): Event =>
  finalizeEvent({ kind, created_at: now - age, content: '', tags }, key);

const orderEvent = (
  key: Uint8Array,
  amount: string,
  age = 0,
  status = 'pending',
  network = 'mainnet',
): Event =>
  sign(key, 38383, age, [
    ['d', 'order'],
    ['s', status],
    ['network', network],
    ['y', 'robosats'],
    ['f', 'USD'],
    ['fa', amount],
    ['expiration', String(now + 3600), '10800'],
    ['source', 'http://coordinator.onion/order/temple/42'],
  ]);

const ratingOf = (
  voter: Uint8Array,
  age: number,
  rating: string,
  token: string,
  ...pubkeys: string[]
): Event =>
  sign(voter, 31986, age, [
    ['sig', token === 'valid' ? coordinatorToken(getPublicKey(voter)) : token],
    ['d', 'temple:42'],
    ...pubkeys.map((pubkey) => ['p', pubkey]),
    ['rating', rating],
  ]);

const ratingEvent = (rating: string, token: string, ...pubkeys: string[]): Event =>
  ratingOf(generateSecretKey(), 0, rating, token, ...pubkeys);

const coordinatorToken = (voter: string): string =>
  Buffer.from(schnorr.sign(new TextEncoder().encode(`${voter}42`), keys[0])).toString('hex');

/** The event with the lower id, which counts, and both in one of the two orders in which they can arrive. */
const sameSecond = (events: Event[], arrives: string): { lower: Event; arrival: Event[] } => {
  const [lower, higher] = [...events].sort((a, b) => (a.id < b.id ? -1 : 1));
  return { lower, arrival: arrives === 'first' ? [lower, higher] : [higher, lower] };
};

/** A relay that holds `stored`. On `answer` it answers the requests that are still open. */
const relayWith = (...stored: Event[]) => {
  const asked = new Map<string, Filter>();
  const listeners: Array<(event: unknown) => void> = [];
  const openings: Array<() => void> = [];
  const tell = (...message: unknown[]): void => {
    listeners.forEach((cb) => cb({ data: JSON.stringify(message) }));
  };
  const connection: WebsocketConnection = {
    send: (message) => {
      const [type, subId, filter] = JSON.parse(message);
      if (type === 'REQ') asked.set(subId, filter);
      else asked.delete(subId);
    },
    close: () => {},
    getReadyState: () => WebsocketState.OPEN,
    onMessage: (callback) => {
      listeners.push(callback);
    },
    onOpen: (callback) => {
      openings.push(callback);
    },
    onClose: () => {},
    onError: () => {},
  };
  return {
    connection,
    reopen: () => openings.forEach((cb) => cb()),
    answer: () =>
      asked.forEach((filter, subId) => {
        asked.delete(subId);
        const found = stored.filter((event) => matchFilter(filter, event));
        found.forEach((event) => tell('EVENT', subId, event));
        tell('EOSE', subId);
      }),
  };
};

describe('Federation with signed relay events', () => {
  let federation: Federation;
  let receive: (subId: string, ...events: Event[]) => void;

  const connect = async (...relays: Array<ReturnType<typeof relayWith>>): Promise<void> => {
    relays.forEach(({ connection }) => {
      jest.mocked(websocketClient.open).mockResolvedValueOnce(connection);
    });
    federation.roboPool.connect(relays.map((_relay, index) => `wss://relay${index}`));
    await Promise.resolve();
  };

  const amounts = (): string[] =>
    Object.values(federation.book)
      .filter((order): order is PublicOrder => order != null)
      .map((order) => order.amount ?? '')
      .sort();

  beforeAll(() => {
    Object.defineProperty(window, 'location', { value: new URL('https://robosats.example') });
  });

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const listeners: Array<(event: unknown) => void> = [];
    const connection: WebsocketConnection = {
      send: jest.fn(),
      close: jest.fn(),
      getReadyState: () => WebsocketState.OPEN,
      onMessage: (callback) => {
        listeners.push(callback);
      },
      onOpen: () => {},
      onClose: () => {},
      onError: () => {},
    };
    receive = (subId, ...events) => {
      events.forEach((event) => {
        listeners.forEach((cb) => cb({ data: JSON.stringify(['EVENT', subId, event]) }));
      });
    };
    jest.spyOn(websocketClient, 'open').mockResolvedValue(connection);

    federation = new Federation(
      'clearnet',
      { network: 'mainnet', connection: 'nostr' } as Settings,
      'https://robosats.example',
    );
    const coordinators = federation.getCoordinators();
    coordinators[0].nostrHexPubkey = first;
    coordinators[1].nostrHexPubkey = second;
    setFederationPubkeys([first, second]);
    setLiveCoordinators(coordinators);
    federation.roboPool.connect(['wss://relay']);
    await Promise.resolve();
  });

  afterEach(() => {
    federation.roboPool.close();
    jest.restoreAllMocks();
  });

  describe('order book', () => {
    beforeEach(() => {
      federation.loadBookNostr(true);
    });

    it('keeps the orders of two authors apart when they use the same d tag', () => {
      receive('subscribeBook', orderEvent(keys[0], '10', 5), orderEvent(keys[1], '20', 5));
      expect(amounts()).toEqual(['10', '20']);

      receive('subscribeBookClosed', orderEvent(keys[1], '20', 0, 'canceled'));
      expect(amounts()).toEqual(['10']);
    });

    it('does not let an older event replace a newer one', () => {
      receive('subscribeBook', orderEvent(keys[0], '10', 5));
      receive('subscribeBookClosed', orderEvent(keys[0], '10', 60, 'canceled'));
      expect(amounts()).toEqual(['10']);

      receive('subscribeBookClosed', orderEvent(keys[0], '10', 1, 'success'));
      receive('subscribeBook', orderEvent(keys[0], '10', 5));
      expect(amounts()).toEqual([]);
    });

    it.each(['first', 'last'])(
      'takes the lower id of two events from the same second when it arrives %s',
      (arrives) => {
        const { lower, arrival } = sameSecond(
          [orderEvent(keys[0], '10'), orderEvent(keys[0], '20')],
          arrives,
        );
        receive('subscribeBook', ...arrival);
        expect(amounts()).toEqual([lower.tags.find(([name]) => name === 'fa')?.[1]]);
      },
    );

    it('does not bring a closed order back when the book is loaded again', () => {
      const open = orderEvent(keys[1], '20', 5);
      receive('subscribeBook', orderEvent(keys[0], '10', 5), open);
      receive('subscribeBookClosed', orderEvent(keys[0], '10', 1, 'success'));

      federation.loadBookNostr(false);
      receive('subscribeBook', orderEvent(keys[0], '10', 5), open);
      expect(amounts()).toEqual(['20']);
    });

    it.each<[string, Event[]]>([
      ['no orders', []],
      ['only an older copy of an order', [orderEvent(keys[0], '9', 60)]],
    ])('keeps the orders of the other relays when one with %s reopens', async (_name, stored) => {
      const behind = relayWith(...stored);
      const current = relayWith(orderEvent(keys[0], '10'), orderEvent(keys[1], '20'));
      await connect(behind, current);
      [behind, current].forEach((relay) => relay.answer());
      expect(amounts()).toEqual(['10', '20']);

      behind.reopen();
      [behind, current].forEach((relay) => relay.answer());
      expect(amounts()).toEqual(['10', '20']);
    });

    it('shows the orders of the network that the user switches to', async () => {
      receive('subscribeBook', orderEvent(keys[0], '30'));
      jest.spyOn(federation, 'loadCoordinatorData').mockResolvedValue(undefined);
      federation.setConnection(
        'onion',
        { network: 'testnet', connection: 'nostr' } as Settings,
        'https://robosats.example',
        'any',
      );
      await Promise.resolve();

      // The first one is older than the order with the same number on the other network.
      receive(
        'subscribeBook',
        orderEvent(keys[0], '10', 5, 'pending', 'testnet'),
        orderEvent(keys[1], '20'),
      );
      expect(amounts()).toEqual(['10']);
    });
  });

  describe('ratings', () => {
    it('counts a rating only for one of its coordinators, and only between 0 and 1', () => {
      federation.loadRatings();
      receive(
        'subscribeRatings',
        ratingEvent('0.8', 'none', first),
        ratingEvent('1000', 'none', first),
        ratingEvent('-1000', 'none', first),
        ratingEvent('great', 'none', first),
        ratingEvent('1', 'none', 'a'.repeat(64), first),
        ratingEvent('1', 'none', '__proto__', first),
      );

      expect(Object.values(federation.ratings[first])).toEqual([0.8]);
      expect(Object.keys(federation.ratings)).not.toContain('a'.repeat(64));
      expect(Object.keys(Object.prototype)).toEqual([]);
    });

    it('filters out ratings without a valid token once the user asks for it', () => {
      federation.loadRatings();
      federation.loadRatings(true);
      receive(
        'subscribeRatings',
        ratingEvent('0.2', '0'.repeat(128), first),
        ratingEvent('1', 'valid', first),
      );
      expect(Object.values(federation.ratings[first])).toEqual([1]);
    });

    it('counts the newest rating of a voter, in whatever order they arrive', () => {
      const voter = generateSecretKey();
      federation.loadRatings();
      receive(
        'subscribeRatings',
        ratingOf(voter, 60, '0.6', 'none', first),
        ratingOf(voter, 5, '0.2', 'none', first),
        ratingOf(voter, 600, '1', 'none', first),
      );
      expect(Object.values(federation.ratings[first])).toEqual([0.2]);
    });

    it.each(['first', 'last'])(
      'counts the lower id of two ratings from the same second when it arrives %s',
      (arrives) => {
        const voter = generateSecretKey();
        const { lower, arrival } = sameSecond(
          ['0.2', '0.6'].map((rating) => ratingOf(voter, 5, rating, 'none', first)),
          arrives,
        );
        federation.loadRatings();
        receive('subscribeRatings', ...arrival);
        expect(Object.values(federation.ratings[first]).map(String)).toEqual([
          lower.tags.find(([name]) => name === 'rating')?.[1],
        ]);
      },
    );

    it('counts the newest rating with a valid token once the user asks for it', () => {
      const voter = generateSecretKey();
      const ratings = [
        ratingOf(voter, 5, '0.2', '0'.repeat(128), first),
        ratingOf(voter, 60, '0.6', 'valid', first),
        ratingOf(voter, 600, '1', 'valid', first),
      ];
      federation.loadRatings();
      receive('subscribeRatings', ...ratings);
      federation.loadRatings(true);
      receive('subscribeRatings', ...ratings);
      expect(Object.values(federation.ratings[first])).toEqual([0.6]);
    });

    it('checks and shows a rating once, however many relays send it', () => {
      const updated = jest.fn();
      federation.loadRatings(true);
      federation.registerHook('onFederationUpdate', updated);
      const rating = ratingEvent('1', 'valid', first);
      receive('subscribeRatings', rating, rating, rating);
      expect(updated).toHaveBeenCalledTimes(1);
      expect(Object.values(federation.ratings[first])).toEqual([1]);
    });

    it('waits for the ratings of every relay', async () => {
      const quick = relayWith();
      const slow = relayWith(ratingEvent('0.8', 'none', first));
      await connect(quick, slow);

      federation.loadRatings();
      [quick, slow].forEach((relay) => relay.answer());
      expect(Object.values(federation.ratings[first])).toEqual([0.8]);
    });
  });
});
