import { useLocalSearchParams } from "expo-router";
import { WordScreen } from "../../components/WordScreen";

/** Word detail route for PR 14. */
export default function WordRoute() {
  const { id, sense } = useLocalSearchParams<{ id?: string; sense?: string }>();
  return <WordScreen entryId={id} initialSenseId={sense} />;
}
