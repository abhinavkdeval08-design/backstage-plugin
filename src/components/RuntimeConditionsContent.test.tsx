/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RuntimeConditionsContent } from './RuntimeConditionsContent';

let catalogs: { url: string }[] = [];

jest.mock('@backstage/plugin-catalog-react', () => ({
  useEntity: () => ({
    entity: {
      metadata: {
        name: 'Orders',
        annotations: { 'backstage.io/source-location': 'url:https://github.com/acme/orders' },
      },
    },
  }),
}));
jest.mock('@backstage/core-plugin-api', () => ({
  useApi: () => ({
    getOptionalConfigArray: () => catalogs.map(c => ({ getString: () => c.url })),
  }),
  useApiHolder: () => ({ get: () => undefined }),
}));
jest.mock('@backstage/plugin-kubernetes-react', () => ({ kubernetesApiRef: {} }));
jest.mock('@backstage/core-components', () => ({
  InfoCard: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
  Progress: () => null,
  ResponseErrorPanel: ({ error }: { error: Error }) => <p role="alert">{error.message}</p>,
  Table: () => null,
  Link: () => null,
}));
jest.mock('./ProfileForm', () => ({
  ProfileForm: (props: { workloadUri: string; defaultName: string }) => (
    <p>
      {props.workloadUri} {props.defaultName}
    </p>
  ),
}));

afterEach(cleanup);

it('offers no form until a catalog is configured', async () => {
  catalogs = [];
  render(<RuntimeConditionsContent />);
  await screen.findByText(/No RuntimeConditionsProfile found/);
  expect(screen.queryByRole('button', { name: 'Create profile' })).toBeNull();
});

it("opens the form for the component's source location", async () => {
  catalogs = [{ url: 'https://github.com/acme/catalog/tree/main/catalog' }];
  render(<RuntimeConditionsContent />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create profile' }));
  expect(screen.getByText('https://github.com/acme/orders orders')).toBeTruthy();
});

it('shows a catalog URL that cannot work', async () => {
  catalogs = [{ url: 'https://example.com/catalog' }];
  render(<RuntimeConditionsContent />);
  expect((await screen.findByRole('alert')).textContent).toContain('must look like');
});
