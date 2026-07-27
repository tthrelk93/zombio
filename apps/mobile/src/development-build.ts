import Constants, { ExecutionEnvironment } from 'expo-constants';

export function assertDevelopmentBuild(): void {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    throw new Error(
      'ZombIO requires an iOS or Android development build; Expo Go cannot exercise background location and notification behavior.',
    );
  }
}
