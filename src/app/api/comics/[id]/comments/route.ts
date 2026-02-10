import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { eq, and } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { moderateComment } from "@/lib/comment-moderation";
import { db } from "@/lib/db";
import { comments, comics } from "@/lib/schema";

// GET - List comments for a comic
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await auth.api.getSession({
      headers: req.headers,
    });

    // Fetch all top-level comments for the comic
    const allComments = await db.query.comments.findMany({
      where: eq(comments.comicId, id),
      orderBy: (c: any, { asc }: any) => [asc(c.createdAt)],
      with: {
        user: {
          columns: {
            id: true,
            name: true,
            image: true,
          },
        },
        replies: {
          with: {
            user: {
              columns: {
                id: true,
                name: true,
                image: true,
              },
            },
          },
          orderBy: (r: any, { asc }: any) => [asc(r.createdAt)],
        },
        likes: {
          columns: {
            userId: true,
          },
        },
      },
    });

    // Get comic to check owner
    const comic = await db.query.comics.findFirst({
      where: eq(comics.id, id),
      columns: {
        userId: true,
      },
    });

    // Filter to only top-level comments (no parentId) and add like counts
    const topLevelComments = allComments
      .filter((c: typeof comments.$inferSelect) => !(c as any).parentId)
      .map((comment: any) => ({
        ...comment,
        likesCount: comment.likes.length,
        isLiked: session?.user ? comment.likes.some((l: any) => l.userId === session.user.id) : false,
        replies: (comment.replies || []).map((reply: any) => {
          const replyLikes = reply.likes || [];
          return {
            ...reply,
            likesCount: replyLikes.length,
            isLiked: session?.user ? replyLikes.some((l: any) => l.userId === session.user.id) : false,
          };
        }),
      }));

    // Sort comments:
    // - Current viewer's own comments always at top (by creation time)
    // - If viewer is NOT creator: creator's comments next (by creation time)
    // - All other comments by popularity (likes)
    const currentUserId = session?.user?.id;
    const sortedComments = topLevelComments.sort((a: any, b: any) => {
      const aIsViewer = currentUserId && a.userId === currentUserId;
      const bIsViewer = currentUserId && b.userId === currentUserId;
      const aIsCreator = comic?.userId && a.userId === comic.userId;
      const bIsCreator = comic?.userId && b.userId === comic.userId;
      const viewerIsCreator = currentUserId && comic?.userId === currentUserId;

      // Current viewer's comments always at the very top (sorted by creation time)
      if (aIsViewer && bIsViewer) {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (aIsViewer && !bIsViewer) return -1;
      if (!aIsViewer && bIsViewer) return 1;

      // If viewer is NOT the creator, creator's comments come next
      if (!viewerIsCreator) {
        if (aIsCreator && bIsCreator) {
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        }
        if (aIsCreator && !bIsCreator) return -1;
        if (!aIsCreator && bIsCreator) return 1;
      }

      // For all other comments, sort by likes (most popular first)
      const bLikes = b.likesCount || 0;
      const aLikes = a.likesCount || 0;
      if (bLikes !== aLikes) return bLikes - aLikes;

      // Tiebreaker: newer comments first
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return NextResponse.json({
      comments: sortedComments,
      comicOwnerId: comic?.userId || null,
    });
  } catch (error) {
    console.error("List comments error:", error);
    return NextResponse.json(
      { error: "Failed to fetch comments" },
      { status: 500 }
    );
  }
}

// POST - Add a comment
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await auth.api.getSession({
      headers: req.headers,
    });

    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { content, parentId } = await req.json();

    if (!content || content.trim().length === 0) {
      return NextResponse.json(
        { error: "Content required" },
        { status: 400 }
      );
    }

    // Verify comic exists
    const comic = await db.query.comics.findFirst({
      where: eq(comics.id, id),
    });

    if (!comic) {
      return NextResponse.json({ error: "Comic not found" }, { status: 404 });
    }

    // If parentId is provided, verify the parent comment exists
    if (parentId) {
      const parentComment = await db.query.comments.findFirst({
        where: eq(comments.id, parentId),
      });
      if (!parentComment) {
        return NextResponse.json({ error: "Parent comment not found" }, { status: 404 });
      }
      if (parentComment.comicId !== id) {
        return NextResponse.json({ error: "Parent comment does not belong to this comic" }, { status: 400 });
      }
    }

    // Moderate the comment content
    const trimmedContent = content.trim();
    const moderationResult = moderateComment(trimmedContent);

    const insertedComments = await db
      .insert(comments)
      .values({
        id: randomUUID(),
        comicId: id,
        userId: session.user.id,
        parentId: parentId || null,
        content: trimmedContent,
        isCensored: moderationResult.isCensored,
        censoredContent: moderationResult.isCensored ? moderationResult.censoredContent : null,
      })
      .returning();

    const insertedComment = insertedComments[0];
    if (!insertedComment) {
      throw new Error("Failed to create comment");
    }

    // Fetch the comment with user relation populated
    const comment = await db.query.comments.findFirst({
      where: eq(comments.id, insertedComment.id),
      with: {
        user: true,
      },
    });

    return NextResponse.json({ comment });
  } catch (error) {
    console.error("Create comment error:", error);
    return NextResponse.json(
      { error: "Failed to create comment" },
      { status: 500 }
    );
  }
}

// DELETE - Delete a comment (only by comment owner)
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Comic ID from params (unused but required by route structure)
    await params;
    const session = await auth.api.getSession({
      headers: req.headers,
    });

    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const commentId = searchParams.get("commentId");

    if (!commentId) {
      return NextResponse.json(
        { error: "Comment ID required" },
        { status: 400 }
      );
    }

    // Verify ownership
    const comment = await db.query.comments.findFirst({
      where: eq(comments.id, commentId),
    });

    if (!comment) {
      return NextResponse.json({ error: "Comment not found" }, { status: 404 });
    }

    if (comment.userId !== session.user.id) {
      return NextResponse.json(
        { error: "Forbidden - not your comment" },
        { status: 403 }
      );
    }

    await db
      .delete(comments)
      .where(and(eq(comments.id, commentId), eq(comments.userId, session.user.id)));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Delete comment error:", error);
    return NextResponse.json(
      { error: "Failed to delete comment" },
      { status: 500 }
    );
  }
}
