import { useLocalSearchParams } from "expo-router";
import { WordScreen } from "../../components/WordScreen";

/** Word detail route for PR 14. */
export default function WordRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <WordScreen entryId={id} />;
}
