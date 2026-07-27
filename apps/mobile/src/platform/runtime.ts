import type { MobilePlatformPorts } from './ports';
import { createPlatformPorts } from './resolved-adapter';

let injectedPorts: MobilePlatformPorts | null = null;
let resolvedPorts: MobilePlatformPorts | null = null;

export function getMobilePlatformPorts(): MobilePlatformPorts {
  if (injectedPorts) {
    return injectedPorts;
  }
  resolvedPorts ??= createPlatformPorts();
  return resolvedPorts;
}

export function injectMobilePlatformPorts(ports: MobilePlatformPorts | null): void {
  injectedPorts = ports;
}
