import { StyleSheet, Text, View, useColorScheme } from "react-native";
import { getTheme, resolveThemeMode } from "../../theme/tokens";

export default function SettingsTab() {
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  return (
    <View style={[styles.container, { backgroundColor: theme.colors.bg }]}>
      <Text style={[styles.title, { color: theme.colors.text }]}>Settings</Text>
      <Text style={[styles.sub, { color: theme.colors.text2 }]}>Settings placeholder</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  title: { fontSize: 24, fontWeight: "700", marginBottom: 8 },
  sub: { fontSize: 14 },
});
