const canSettle = (actor) => actor.kind === "user" || actor.kind === "system";
export const createDefaultMemoryPolicy = (options) => {
    const ownerUserId = options?.ownerUserId;
    const canRead = (actor, item) => {
        switch (item.scope) {
            case "workspace_shared":
            case "session_shared":
                return true;
            case "user_private":
            case "portable_user": {
                const itemOwner = item.author.ownerUserId;
                if (itemOwner === undefined)
                    return false;
                if (ownerUserId !== undefined && ownerUserId !== itemOwner)
                    return false;
                return actor.ownerUserId === itemOwner;
            }
            case "agent_private": {
                const itemLane = item.author.laneId;
                if (itemLane === undefined)
                    return false;
                if (actor.kind !== "agent" && actor.kind !== "agent_instance")
                    return false;
                return actor.laneId === itemLane;
            }
        }
    };
    return {
        canRead,
        canPropose: (_actor, _scope) => true,
        canApprove: (actor, _item) => canSettle(actor),
        canArchive: (actor, _item) => canSettle(actor),
    };
};
//# sourceMappingURL=policy.js.map