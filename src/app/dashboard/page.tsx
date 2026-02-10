"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Loader2 } from "lucide-react";
import { ComicCard } from "@/components/comic/comic-card";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/auth-client";

const COMICS_PER_PAGE = 12;

export default function DashboardPage() {
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [comics, setComics] = useState<any[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [totalCount, setTotalCount] = useState(0);

  useEffect(() => {
    if (session) {
      fetchComics(1, true);
    }
  }, [session]);

  useEffect(() => {
    if (!isPending && !session) {
      router.replace("/register");
    }
  }, [isPending, session, router]);

  const fetchComics = async (pageNum: number, reset: boolean = false) => {
    try {
      if (reset) {
        setLoading(true);
      } else {
        setLoadingMore(true);
      }

      const response = await fetch(`/api/comics?page=${pageNum}&limit=${COMICS_PER_PAGE}`);
      if (response.ok) {
        const data = await response.json();
        const newComics = data.comics || [];

        if (reset) {
          setComics(newComics);
        } else {
          setComics((prev) => [...prev, ...newComics]);
        }

        setTotalCount(data.pagination?.total || 0);
        setHasMore((data.pagination?.total || 0) > pageNum * COMICS_PER_PAGE);
      }
    } catch (error) {
      console.error("Failed to fetch comics:", error);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const handleLoadMore = () => {
    const nextPage = page + 1;
    setPage(nextPage);
    fetchComics(nextPage, false);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this comic?")) {
      return;
    }

    try {
      const response = await fetch(`/api/comics?id=${id}`, {
        method: "DELETE",
      });
      if (response.ok) {
        setComics(comics.filter((c) => c.id !== id));
        setTotalCount((prev) => Math.max(0, prev - 1));
      }
    } catch (error) {
      console.error("Failed to delete comic:", error);
    }
  };

  const handleVisibilityToggle = async (id: string, isPublic: boolean) => {
    // Optimistically update the UI
    const previousComics = [...comics];
    setComics(comics.map((c) => (c.id === id ? { ...c, isPublic } : c)));

    try {
      const response = await fetch(`/api/comics/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublic }),
      });
      if (!response.ok) {
        // Revert on error
        setComics(previousComics);
        console.error("Failed to update visibility");
      }
    } catch (error) {
      // Revert on error
      setComics(previousComics);
      console.error("Failed to update visibility:", error);
    }
  };

  // Filter comics based on selected subject
  const filteredComics = comics.filter((c) => {
    if (!selectedSubject) return true;
    return (c.tags || [c.subject]).includes(selectedSubject);
  });

  // Get unique subjects from all comics (not just filtered)
  const uniqueSubjects = Array.from(
    new Set(comics.flatMap((c) => c.tags || [c.subject]))
  ).sort();

  if (!session && !isPending) {
    return null;
  }

  return (
    <div className="container mx-auto p-6">
      {isPending ? (
        <div className="flex justify-center items-center min-h-[50vh]">
          Loading...
        </div>
      ) : !session ? null : (
        <>
          <div className="flex items-center justify-between mb-8">
            <div>
              <h1 className="text-3xl font-bold">My Comics</h1>
              {totalCount > 0 && (
                <p className="text-sm text-muted-foreground mt-1">
                  {totalCount} comic{totalCount !== 1 ? "s" : ""} total
                </p>
              )}
            </div>
            <Button asChild>
              <Link href="/create">
                <Plus className="h-4 w-4 mr-2" />
                Create New Comic
              </Link>
            </Button>
          </div>

          {loading ? (
            <div className="text-center py-12">
              <p className="text-muted-foreground">Loading your comics...</p>
            </div>
          ) : comics.length > 0 ? (
            <>
              {/* Subject Filter */}
              {uniqueSubjects.length > 0 && (
                <div className="mb-6">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={selectedSubject === null ? "default" : "outline"}
                      size="sm"
                      onClick={() => setSelectedSubject(null)}
                    >
                      All Subjects
                    </Button>
                    {uniqueSubjects.map((subject) => (
                      <Button
                        key={subject}
                        variant={selectedSubject === subject ? "default" : "outline"}
                        size="sm"
                        onClick={() => setSelectedSubject(subject)}
                      >
                        {subject}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              {/* Comics Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredComics.map((comic) => (
                  <ComicCard
                    key={comic.id}
                    {...comic}
                    thumbnailUrl={comic.panels?.[0]?.imageUrl}
                    panelCount={comic.metadata?.panelCount}
                    isPublic={comic.isPublic}
                    createdAt={comic.createdAt}
                    onDelete={handleDelete}
                    onVisibilityToggle={handleVisibilityToggle}
                  />
                ))}
              </div>

              {/* Load More Button */}
              {hasMore && !selectedSubject && (
                <div className="flex justify-center mt-8">
                  <Button
                    variant="outline"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Loading...
                      </>
                    ) : (
                      `Load More (${comics.length} of ${totalCount})`
                    )}
                  </Button>
                </div>
              )}

              {/* End of list message */}
              {!hasMore && !selectedSubject && (
                <div className="text-center mt-8 text-muted-foreground">
                  You've reached the end of your comics
                </div>
              )}

              {/* Filter result count */}
              {selectedSubject && (
                <div className="text-center mt-8 text-muted-foreground">
                  Showing {filteredComics.length} comic{filteredComics.length !== 1 ? "s" : ""} for "{selectedSubject}"
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-12">
              <p className="text-muted-foreground mb-4">
                You haven&apos;t created any comics yet.
              </p>
              <Button asChild>
                <Link href="/create">Create Your First Comic</Link>
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
