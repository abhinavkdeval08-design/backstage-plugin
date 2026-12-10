export interface Config {
  /** Settings of the Runtime Conditions plugin. */
  runtimeConditions?: {
    /**
     * Extension catalogs the profile form can offer extensions from.
     * @visibility frontend
     */
    catalogs?: Array<{
      /**
       * A GitHub directory that holds extension definitions, e.g.
       * https://github.com/runtimeconditions/extensions/tree/main/catalog
       * @visibility frontend
       */
      url: string;
    }>;
  };
}
