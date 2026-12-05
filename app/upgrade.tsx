import { useEffect } from "react";
import { useRouter } from "expo-router";

export default function UpgradeRedirectScreen() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/subscription" as any);
  }, [router]);
  return null;
}
