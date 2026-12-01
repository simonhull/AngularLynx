import { render } from '@blotch/angular-lynx-testing-library';

import { Greeting } from './greeting';

it('renders through the Lynx renderer into jsdom', async () => {
  const { getByText } = await render(Greeting, { inputs: { name: 'Lynx' } });
  expect(getByText('Hello Lynx')).toBeTruthy();
});
