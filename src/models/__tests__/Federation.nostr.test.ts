import { schnorr } from '@noble/curves/secp256k1.js';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools';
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

const orderEvent = (key: Uint8Array, amount: string, age = 0, status = 'pending'): Event =>
  sign(key, 38383, age, [
    ['d', 'order'],
    ['s', status],
    ['network', 'mainnet'],
    ['y', 'robosats'],
    ['f', 'USD'],
    ['fa', amount],
    ['expiration', String(now + 3600), '10800'],
    ['source', 'http://coordinator.onion/order/temple/42'],
  ]);

const ratingEvent = (rating: string, token: string, ...pubkeys: string[]): Event => {
  const voter = generateSecretKey();
  return sign(voter, 31986, 0, [
    ['sig', token === 'valid' ? coordinatorToken(getPublicKey(voter)) : token],
    ['d', 'temple:42'],
    ...pubkeys.map((pubkey) => ['p', pubkey]),
    ['rating', rating],
  ]);
};

const coordinatorToken = (voter: string): string =>
  Buffer.from(schnorr.sign(new TextEncoder().encode(`${voter}42`), keys[0])).toString('hex');

describe('Federation with signed relay events', () => {
  let federation: Federation;
  let receive: (subId: string, ...events: Event[]) => void;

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
      receive('subscribeBook', orderEvent(keys[0], '10'), orderEvent(keys[1], '20'));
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

    it('does not bring a closed order back when the book is loaded again', () => {
      const open = orderEvent(keys[1], '20', 5);
      receive('subscribeBook', orderEvent(keys[0], '10', 5), open);
      receive('subscribeBookClosed', orderEvent(keys[0], '10', 1, 'success'));

      federation.loadBookNostr(false);
      receive('subscribeBook', orderEvent(keys[0], '10', 5), open);
      expect(amounts()).toEqual(['20']);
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
  });
});
