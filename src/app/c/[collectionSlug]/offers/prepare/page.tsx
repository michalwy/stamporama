import { redirect } from "next/navigation";

// The Prepare screen (#1894) is the Listing screen's Preparing tab since #2811: an old link, a
// bookmark or a pinned sidebar entry lands there with its filters kept.

interface PreparePageProps {
  params: Promise<{ collectionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function PreparePage({ params, searchParams }: PreparePageProps) {
  const { collectionSlug } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, v);
  }
  query.set("tab", "preparing");
  redirect(`/c/${collectionSlug}/offers/listing?${query.toString()}`);
}
