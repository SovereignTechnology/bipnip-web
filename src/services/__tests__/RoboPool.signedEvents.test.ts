import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  verifyEvent,
  type Event,
} from 'nostr-tools';
import type { Settings } from '../../models';
import RoboPool, { setFederationPubkeys } from '../RoboPool';
import { websocketClient, WebsocketState, type WebsocketConnection } from '../Websocket';

jest.mock('../System', () => ({ systemClient: { setItem: jest.fn() } }));
jest.mock('nostr-tools', () => {
  const actual = jest.requireActual('nostr-tools');
  return { ...actual, verifyEvent: jest.fn(actual.verifyEvent) };
});

const coordinatorKey = generateSecretKey();
const coordinator = getPublicKey(coordinatorKey);
const strangerKey = generateSecretKey();
const now = (): number => Math.floor(Date.now() / 1000);
let count = 0;

const orderEvent = (key: Uint8Array, changes: Partial<Event> = {}): Event =>
  JSON.parse(
    JSON.stringify(
      finalizeEvent(
        {
          kind: 38383,
          created_at: now(),
          // Its own id each time: one that was verified before is not verified again.
          content: String((count += 1)),
          tags: [
            ['d', 'order'],
            ['s', 'pending'],
            ['network', 'mainnet'],
          ],
          ...changes,
        },
        key,
      ),
    ),
  );

const ratingEvent = (changes: Partial<Event> = {}): Event =>
  orderEvent(strangerKey, {
    kind: 31986,
    tags: [
      ['d', 'temple:1'],
      ['p', coordinator],
      ['rating', '1'],
    ],
    ...changes,
  });

describe('RoboPool events from a relay that cannot be trusted', () => {
  let pool: RoboPool;
  let receive: (...message: unknown[]) => void;
  let send: jest.Mock;
  let onevent: jest.Mock;

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const listeners: Array<(event: unknown) => void> = [];
    send = jest.fn();
    const connection: WebsocketConnection = {
      send,
      close: jest.fn(),
      getReadyState: () => WebsocketState.OPEN,
      onMessage: (callback) => {
        listeners.push(callback);
      },
      onOpen: () => {},
      onClose: () => {},
      onError: () => {},
    };
    receive = (...message) => {
      listeners.forEach((listener) => listener({ data: JSON.stringify(message) }));
    };
    jest.spyOn(websocketClient, 'open').mockResolvedValue(connection);
    jest.mocked(verifyEvent).mockClear();

    setFederationPubkeys([coordinator]);
    pool = new RoboPool({ network: 'mainnet' } as Settings);
    pool.connect(['wss://relay']);
    await Promise.resolve();
    onevent = jest.fn();
  });

  afterEach(() => {
    pool.close();
    jest.restoreAllMocks();
  });

  describe('order book', () => {
    beforeEach(() => {
      pool.subscribeBook(true, { onevent, oneose: jest.fn() });
    });

    const orderWithStatus = (status: string, changes: Partial<Event> = {}): Event =>
      orderEvent(coordinatorKey, {
        tags: [
          ['d', 'order'],
          ['s', status],
          ['network', 'mainnet'],
        ],
        ...changes,
      });

    it.each([
      ['subscribeBook', 'pending', 'success'],
      ['subscribeBookClosed', 'success', 'pending'],
    ])('takes from %s only a signed order that is %s', (subId, asked, other) => {
      const event = orderWithStatus(asked);
      receive('EVENT', subId, orderWithStatus(other));
      receive('EVENT', subId, event);
      expect(onevent).toHaveBeenCalledTimes(1);
      expect(onevent).toHaveBeenCalledWith(expect.objectContaining({ id: event.id }));
    });

    it('takes the oldest order it asked for, also when the answer needs a minute', () => {
      const [, , filter] = JSON.parse(send.mock.calls[0][0]);
      const event = orderEvent(coordinatorKey, { created_at: filter.since });
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60000);
      receive('EVENT', 'subscribeBook', event);
      expect(onevent).toHaveBeenCalledTimes(1);
    });

    it('refuses an order without the signature of its author', () => {
      const event = orderEvent(coordinatorKey);
      const forged = { ...orderEvent(strangerKey), pubkey: coordinator };
      const changed = { ...event, tags: [...event.tags, ['fa', '1']] };

      receive('EVENT', 'subscribeBook', { ...event, sig: '0'.repeat(128) });
      receive('EVENT', 'subscribeBook', { ...event, sig: undefined });
      receive('EVENT', 'subscribeBook', forged);
      receive('EVENT', 'subscribeBook', changed);
      expect(onevent).not.toHaveBeenCalled();
    });

    it('refuses a changed copy of an order it has already verified', () => {
      const event = orderEvent(coordinatorKey);
      receive('EVENT', 'subscribeBook', event);
      receive('EVENT', 'subscribeBook', { ...event, tags: [...event.tags, ['fa', '1']] });
      receive('EVENT', 'subscribeBook', { ...event, sig: '0'.repeat(128) });
      receive('EVENT', 'subscribeBook', { ...event, sig: undefined });
      expect(onevent).toHaveBeenCalledTimes(1);
    });

    it('refuses an order of an author, a kind or a time it did not ask for', () => {
      receive('EVENT', 'subscribeBook', orderEvent(strangerKey));
      receive('EVENT', 'subscribeBook', orderEvent(coordinatorKey, { kind: 1 }));
      receive('EVENT', 'subscribeBook', orderEvent(coordinatorKey, { created_at: now() - 200000 }));
      expect(onevent).not.toHaveBeenCalled();
    });

    it('survives a message that is no event at all', () => {
      expect(() => {
        [undefined, null, 'event', {}, { tags: 'none' }, { tags: [null] }].forEach((event) => {
          receive('EVENT', 'subscribeBook', event);
        });
      }).not.toThrow();
      expect(onevent).not.toHaveBeenCalled();
    });

    it('checks a signature once, however many relays send the event', () => {
      const event = orderEvent(coordinatorKey);
      receive('EVENT', 'subscribeBook', event);
      receive('EVENT', 'subscribeBook', event);
      receive('EVENT', 'subscribeBook', event);
      expect(onevent).toHaveBeenCalledTimes(3);
      expect(verifyEvent).toHaveBeenCalledTimes(1);
    });
  });

  describe('ratings', () => {
    it('takes a signed rating of a coordinator it asked for, and nothing else', () => {
      pool.subscribeRatings({ onevent, oneose: jest.fn() });
      const event = ratingEvent();

      receive('EVENT', 'subscribeRatings', { ...event, sig: '0'.repeat(128) });
      receive('EVENT', 'subscribeRatings', { ...event, pubkey: 'a'.repeat(64) });
      receive('EVENT', 'subscribeRatings', ratingEvent({ kind: 1 }));
      receive('EVENT', 'subscribeRatings', ratingEvent({ tags: [['p', 'a'.repeat(64)]] }));
      expect(onevent).not.toHaveBeenCalled();

      receive('EVENT', 'subscribeRatings', event);
      expect(onevent).toHaveBeenCalledTimes(1);
    });

    it('replaces its handler when the ratings are loaded again', () => {
      const secondOnevent = jest.fn();
      pool.subscribeRatings({ onevent, oneose: jest.fn() });
      pool.subscribeRatings({ onevent: secondOnevent, oneose: jest.fn() });

      receive('EVENT', 'subscribeRatings', ratingEvent());
      expect(onevent).not.toHaveBeenCalled();
      expect(secondOnevent).toHaveBeenCalledTimes(1);
    });
  });
});
