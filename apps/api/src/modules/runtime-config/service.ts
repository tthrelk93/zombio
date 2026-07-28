import {
  PublicRuntimeConfigurationSchema,
  type PublicRuntimeConfiguration,
} from '@zombio/contracts';

export class RuntimeConfigurationService {
  private readonly configuration: PublicRuntimeConfiguration;

  constructor(configuration: PublicRuntimeConfiguration) {
    this.configuration = PublicRuntimeConfigurationSchema.parse(configuration);
  }

  get(): PublicRuntimeConfiguration {
    return { ...this.configuration };
  }
}

export function createRuntimeConfigurationService(
  configuration: PublicRuntimeConfiguration,
): RuntimeConfigurationService {
  return new RuntimeConfigurationService(configuration);
}
