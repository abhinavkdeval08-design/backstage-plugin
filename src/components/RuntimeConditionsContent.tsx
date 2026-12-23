import { useEntity } from '@backstage/plugin-catalog-react';
import { configApiRef, useApi, useApiHolder } from '@backstage/core-plugin-api';
import { KubernetesApi, kubernetesApiRef } from '@backstage/plugin-kubernetes-react';
import { Entity, parseEntityRef } from '@backstage/catalog-model';
import { useState } from 'react';
import useAsync from 'react-use/esm/useAsync';
import {
  InfoCard,
  Table,
  Link,
  Progress,
  ResponseErrorPanel,
} from '@backstage/core-components';
import {
  deploymentsForEntity,
  entitySourceLocationUrl,
  fetchAllProfiles,
  RuntimeConditionsProfile,
} from '../profiles';
import { readCatalogUrls } from '../loader/config';
import { controlStyle } from './ProfileFormFields';
import { ProfileForm } from './ProfileForm';
import { fetchFulfillments, RuntimeConditionsFulfillment } from '../fulfillments';

interface ConditionRow {
  name?: string;
  kind: string;
  interfaceType: string;
  optional: string;
  fulfillmentCount: string;
  fulfillments: RuntimeConditionsFulfillment[];
}

interface ResourceRow {
  environment: string;
  kind: string;
  provider: string;
  reference: string;
  kubernetesLink?: string;
  automation: string;
}

function extensionSourceLink(extension: string): string {
  const m = extension.match(
    /^https:\/\/runtimeconditions\.io\/extensions\/([^/]+)\/([^/]+)\/runtimeconditions\.extension\.yaml$/,
  );
  return m
    ? `https://github.com/runtimeconditions/extensions/blob/main/catalog/rc/${m[1]}/${m[1]}-${m[2]}.yaml`
    : extension;
}

function kubernetesEntityLink(componentRef?: string): string | undefined {
  if (!componentRef) return undefined;
  try {
    const { kind, namespace, name } = parseEntityRef(componentRef);
    return `/catalog/${namespace}/${kind}/${name}/kubernetes`;
  } catch {
    return undefined;
  }
}

const ProfileCard = ({
  kubernetesApi,
  cluster,
  profile,
}: {
  kubernetesApi: KubernetesApi;
  cluster: string;
  profile: RuntimeConditionsProfile;
}) => {
  const { value, loading, error } = useAsync(
    () => fetchFulfillments(kubernetesApi, cluster, profile),
    [kubernetesApi, cluster, profile.metadata.namespace, profile.metadata.name],
  );
  const problem = error
    ? `Could not list RuntimeConditionsFulfillments in ${cluster}: ${error.message}`
    : value?.problem;
  const fulfillments = value?.fulfillments ?? [];

  const data: ConditionRow[] = profile.conditions.map(condition => {
    // Only a named condition can be reported in a fulfillment.
    const conditionFulfillments = condition.name
      ? fulfillments.filter(f => f.spec.condition === condition.name)
      : [];
    const environmentCount = new Set(conditionFulfillments.map(f => f.spec.environment)).size;
    let fulfillmentCount = 'none';
    if (loading) fulfillmentCount = '…';
    else if (problem) fulfillmentCount = 'unknown';
    else if (environmentCount > 0) {
      fulfillmentCount = `${environmentCount} environment${environmentCount === 1 ? '' : 's'}`;
    }
    return {
      name: condition.name,
      kind: condition.kind,
      interfaceType: condition.interface.type,
      optional: condition.optional ? 'yes' : 'no',
      fulfillmentCount,
      fulfillments: conditionFulfillments,
    };
  });

  return (
    <InfoCard
      title={`Runtime Conditions: ${profile.metadata.name}`}
      subheader={`${profile.workload.uri} on ${cluster}`}
    >
      <p>Extensions:</p>
      <ul>
        {profile.extensions.map(extension => (
          <li key={extension}>
            <a href={extensionSourceLink(extension)} target="_blank" rel="noreferrer">
              {extension}
            </a>
          </li>
        ))}
      </ul>
      <Table
        options={{ paging: false, search: false }}
        columns={[
          { title: 'Name', field: 'name' },
          { title: 'Kind', field: 'kind' },
          { title: 'Interface', field: 'interfaceType' },
          { title: 'Optional', field: 'optional' },
          { title: 'Fulfilled in', field: 'fulfillmentCount' },
        ]}
        data={data}
        detailPanel={({ rowData: { fulfillments: rowFulfillments } }: { rowData: ConditionRow }) => {
          const resourceRows: ResourceRow[] = rowFulfillments.flatMap(f =>
            (f.spec.resources ?? []).map(r => ({
              environment: f.spec.environment,
              kind: r.kind,
              provider: r.provider,
              reference: r.reference,
              kubernetesLink: r.provider === 'kubernetes' ? kubernetesEntityLink(r.componentRef) : undefined,
              automation: r.automation ? r.automation.tool : '—',
            })),
          );
          if (resourceRows.length === 0) {
            return (
              <p style={{ margin: 16 }}>
                {loading
                  ? 'Loading fulfillments…'
                  : problem ?? 'No fulfillments reported for this condition.'}
              </p>
            );
          }
          return (
            <div style={{ margin: 16 }}>
              <Table
                options={{ paging: false, search: false, toolbar: false }}
                columns={[
                  { title: 'Environment', field: 'environment' },
                  { title: 'Kind', field: 'kind' },
                  { title: 'Provider', field: 'provider' },
                  {
                    title: 'Reference',
                    field: 'reference',
                    render: (row: ResourceRow) =>
                      row.kubernetesLink ? (
                        <Link to={row.kubernetesLink}>{row.reference}</Link>
                      ) : (
                        row.reference
                      ),
                  },
                  { title: 'Automation', field: 'automation' },
                ]}
                data={resourceRows}
              />
            </div>
          );
        }}
      />
      {problem && <p>{problem}</p>}
    </InfoCard>
  );
};

/** The way into the profile form. Shows nothing until an admin configures a catalog. */
const CreateProfile = ({ entity }: { entity: Entity }) => {
  const config = useApi(configApiRef);
  const [open, setOpen] = useState(false);
  const workloadUri = entitySourceLocationUrl(entity);

  let catalogUrls: string[];
  try {
    catalogUrls = readCatalogUrls(config);
  } catch (error) {
    return <ResponseErrorPanel error={error as Error} />;
  }
  if (!workloadUri || catalogUrls.length === 0) return null;

  if (!open) {
    return (
      <p>
        <button type="button" style={controlStyle} onClick={() => setOpen(true)}>
          Create profile
        </button>
      </p>
    );
  }
  return (
    <InfoCard title="New Runtime Conditions profile">
      <ProfileForm
        catalogUrls={catalogUrls}
        workloadUri={workloadUri}
        defaultName={entity.metadata.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}
      />
      <p>
        <button type="button" style={controlStyle} onClick={() => setOpen(false)}>
          Discard and close
        </button>
      </p>
    </InfoCard>
  );
};

export const RuntimeConditionsContent = () => {
  const { entity } = useEntity();
  const kubernetesApi = useApiHolder().get(kubernetesApiRef);
  const { value, loading, error } = useAsync(
    () => (kubernetesApi ? fetchAllProfiles(kubernetesApi) : Promise.resolve([])),
    [kubernetesApi],
  );

  if (loading) return <Progress />;
  if (error) {
    // A profile can still be written when the clusters cannot be read.
    return (
      <>
        <CreateProfile entity={entity} />
        <ResponseErrorPanel error={error} />
      </>
    );
  }

  const deployments = deploymentsForEntity(value ?? [], entity);

  if (!kubernetesApi || deployments.length === 0) {
    return (
      <>
        <CreateProfile entity={entity} />
        <InfoCard title="Runtime Conditions">
          No RuntimeConditionsProfile found for this component.
        </InfoCard>
      </>
    );
  }

  return (
    <>
      <CreateProfile entity={entity} />
      {deployments.map(({ cluster, profile }) => (
        <ProfileCard
          key={`${cluster}/${profile.metadata.namespace}/${profile.metadata.name}`}
          kubernetesApi={kubernetesApi}
          cluster={cluster}
          profile={profile}
        />
      ))}
    </>
  );
};
