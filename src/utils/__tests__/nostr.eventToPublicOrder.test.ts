import type { Event } from 'nostr-tools';
import defaultFederation from '../../../static/federation.json';
import eventToPublicOrder from '../nostr';

const author = Object.values(defaultFederation)[0].nostrHexPubkey;
const inSeconds = (seconds: number): string => String(Math.floor(Date.now() / 1000) + seconds);

const order = (...changes: string[][]): Event => {
  const tags = [
    ['d', 'order'],
    ['s', 'pending'],
    ['network', 'mainnet'],
    ['y', 'robosats'],
    ['f', 'USD'],
    ['pm', 'Revolut', 'Wise'],
    ['expiration', inSeconds(3600), '10800'],
    ['source', 'http://coordinator.onion/order/temple/42'],
  ].filter(([name]) => !changes.some(([changed]) => changed === name));
  return {
    kind: 38383,
    pubkey: author,
    created_at: 0,
    content: '',
    id: '',
    sig: '',
    tags: [...tags, ...changes],
  };
};

describe('eventToPublicOrder', () => {
  it('reads an order and leaves the event as it was', () => {
    const event = order(['g', 'u4pruyd']);
    const before = JSON.stringify(event);
    const { publicOrder } = eventToPublicOrder(event);

    expect(publicOrder).toMatchObject({ id: 42, payment_method: 'Revolut Wise' });
    expect(publicOrder?.latitude).toBeCloseTo(57.65, 1);
    expect(JSON.stringify(event)).toBe(before);
  });

  it.each([[['g', '']], [['g', 'not a geohash']], [['g']]])(
    'reads an order with the unusable place %j as one without a place',
    (tag) => {
      const { publicOrder } = eventToPublicOrder(order(tag));
      expect(publicOrder).toMatchObject({ id: 42, latitude: null, longitude: null });
    },
  );

  it.each([
    [['expiration', 'soon']],
    [['expiration']],
    [['source', 'http://coordinator.onion/order/temple/']],
    [['source']],
  ])('drops an order it could not show: %j', (tag) => {
    expect(eventToPublicOrder(order(tag))).toMatchObject({ dTag: 'order', publicOrder: null });
  });

  it('reads an order whose expiration has passed as closed', () => {
    const untimed = order();
    untimed.tags = untimed.tags.filter(([name]) => name !== 'expiration');
    [untimed, order(['expiration', inSeconds(60)])].forEach((event) => {
      expect(eventToPublicOrder(event).publicOrder).toMatchObject({ id: 42 });
    });

    const { dTag, publicOrder } = eventToPublicOrder(order(['expiration', inSeconds(-60)]));
    expect(dTag).toBe('order');
    expect(publicOrder).toBeNull();
  });
});
