import { writeOfferSnapshots } from '../src/snapshots.ts';
import { root } from './paths.ts';

const published = await writeOfferSnapshots(root);
for (const { topic, count } of published) {
  console.log(`Published ${count} ${topic} offers.`);
}
