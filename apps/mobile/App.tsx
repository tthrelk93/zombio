import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

import { assertDevelopmentBuild } from './src/development-build';

assertDevelopmentBuild();

export default function App() {
  return (
    <View style={styles.container}>
      <Text>ZombIO mobile shell</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
});
