import { prisma } from "@/lib/prisma";
import "./officials-grid.css";

export async function OfficialsSection() {

    const judges = await prisma.judge.findMany({
        where: {
            event: {
                status: { in: ["APPROVED", "LIVE", "COMPLETED"] }
            },
            active: true
        },
        select: {
            id: true,
            name: true,
            image: true,
            title: true,
            bio: true,
            event: {
                select: {
                    id: true,
                    title: true,
                    type: true,
                }
            }
        }
    });

    // Custom ordering
    const titleOrder = [
        "Pageantry Host",
        "- MC Richoco",
        "Head judge",
        "Judge 1",
        "Judge 2",
    ];

    const sortedJudges = judges.sort((a, b) => {
        const aIndex = titleOrder.indexOf(a.title ?? "");
        const bIndex = titleOrder.indexOf(b.title ?? "");

        return (aIndex === -1 ? Infinity : aIndex) - (bIndex === -1 ? Infinity : bIndex);
    });


    return (
        <div className="container">
            <div className="section-header">
                <span className="section-badge">Officials</span>
                <h2 className="section-title">Meet Our Officials</h2>
            </div>
            <div className="officials-grid" style={{ marginBottom: "24px" }}>
                {sortedJudges.map((judge) => (
                    <article className="official-card" key={judge.id}>
                        <div className="official-image">
                            <img
                                src={judge.image || "/images/default-avatar.png"}
                                alt={judge.name}
                            />
                            <span className="official-role">
                                {judge.title}
                            </span>
                        </div>

                        <div className="official-details">
                            <h3 style={{ fontWeight: "bold" }}>{judge.name}</h3>
                        </div>
                    </article>
                ))}
            </div>
        </div>
    )
}