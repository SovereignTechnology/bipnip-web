import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools';
import RoboPool, { setFederationPubkeys } from '../RoboPool';
import { websocketClient, WebsocketState, type WebsocketConnection } from '../Websocket';
import type { Settings } from '../../models';

jest.mock('../System', () => ({ systemClient: { setItem: jest.fn() } }));

function relayHarness() {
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
  return {
    connection,
    receive: (...message: unknown[]) =>
      listeners.forEach((cb) => cb({ data: JSON.stringify(message) })),
  };
}

function bookEvent(secret: Uint8Array, dTag = '42'): Event {
  return finalizeEvent(
    {
      kind: 38383,
      created_at: Math.floor(Date.now() / 1000),
      content: '',
      tags: [
        ['d', dTag],
        ['network', 'mainnet'],
        ['s', 'pending'],
      ],
    },
    secret,
  );
}

function ratingEvent(secret: Uint8Array, pTag: string): Event {
  return finalizeEvent(
    {
      kind: 31986,
      created_at: Math.floor(Date.now() / 1000),
      content: '',
      tags: [
        ['d', 'test:42'],
        ['p', pTag],
        ['rating', '5'],
      ],
    },
    secret,
  );
}

describe('RoboPool verifies book and rating events', () => {
  let pool: RoboPool;
  let harness: ReturnType<typeof relayHarness>;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    harness = relayHarness();
    jest.spyOn(websocketClient, 'open').mockResolvedValue(harness.connection);
    pool = new RoboPool({ network: 'mainnet' } as Settings);
    pool.connect(['wss://relay']);
    await Promise.resolve();
  });

  afterEach(() => {
    pool.close();
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('book: accepts a verified event from a federation author, drops forged/unknown/other-kind', () => {
    const coordSecret = generateSecretKey();
    const coordPubkey = getPublicKey(coordSecret);
    setFederationPubkeys([coordPubkey]);
    const events = { onevent: jest.fn(), oneose: jest.fn() };
    pool.subscribeBook(false, events);

    const good = bookEvent(coordSecret);
    harness.receive('EVENT', 'subscribeBook', good);
    expect(events.onevent).toHaveBeenCalledTimes(1);

    const tampered = JSON.parse(JSON.stringify(good));
    tampered.sig = '00'.repeat(64);
    harness.receive('EVENT', 'subscribeBook', tampered);
    const stranger = bookEvent(generateSecretKey());
    harness.receive('EVENT', 'subscribeBook', stranger);
    const wrongKind = finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        content: '',
        tags: [
          ['d', '42'],
          ['network', 'mainnet'],
          ['s', 'pending'],
        ],
      },
      coordSecret,
    );
    harness.receive('EVENT', 'subscribeBook', wrongKind);
    expect(events.onevent).toHaveBeenCalledTimes(1);
  });

  it('ratings: accepts verified kind-31986 with a known p tag and drops the rest', () => {
    const coordSecret = generateSecretKey();
    const coordPubkey = getPublicKey(coordSecret);
    const otherCoords = getPublicKey(generateSecretKey());
    const robotSecret = generateSecretKey();
    const events = { onevent: jest.fn(), oneose: jest.fn() };
    pool.subscribeRatings(events, [coordPubkey]);

    harness.receive('EVENT', 'subscribeRatings', ratingEvent(robotSecret, coordPubkey));
    expect(events.onevent).toHaveBeenCalledTimes(1);

    harness.receive('EVENT', 'subscribeRatings', ratingEvent(robotSecret, otherCoords));
    const good = ratingEvent(robotSecret, coordPubkey);
    const tampered = JSON.parse(JSON.stringify(good));
    tampered.sig = '00'.repeat(64);
    harness.receive('EVENT', 'subscribeRatings', tampered);
    const wrongKind = finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        content: '',
        tags: [
          ['d', 'test:42'],
          ['p', coordPubkey],
          ['rating', '5'],
        ],
      },
      robotSecret,
    );
    harness.receive('EVENT', 'subscribeRatings', wrongKind);
    expect(events.onevent).toHaveBeenCalledTimes(1);
  });
});
