import type { FaceCluster } from "ente-new/photos/services/ml/cluster";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetAll = vi.fn<() => Promise<FaceCluster[]>>();
const mockClear = vi.fn();
const mockPut = vi.fn().mockResolvedValue(undefined);
const mockDelete = vi.fn().mockResolvedValue(undefined);
const mockTransaction = vi.fn(() => ({
    store: { clear: mockClear, put: mockPut, delete: mockDelete },
    done: Promise.resolve(),
}));

vi.mock("idb", () => ({
    openDB: vi
        .fn()
        .mockResolvedValue({
            getAll: () => mockGetAll(),
            transaction: () => mockTransaction(),
        }),
    deleteDB: vi.fn(),
}));

import { saveFaceClusters } from "ente-new/photos/services/ml/db";

describe("saveFaceClusters", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("skips write transaction when clusters are unchanged", async () => {
        const existing: FaceCluster[] = [
            { id: "c1", faces: ["1_0", "2_0"] },
            { id: "c2", faces: ["3_0"] },
        ];
        mockGetAll.mockResolvedValueOnce(existing);

        await saveFaceClusters([
            { id: "c1", faces: ["1_0", "2_0"] },
            { id: "c2", faces: ["3_0"] },
        ]);

        expect(mockTransaction).not.toHaveBeenCalled();
        expect(mockClear).not.toHaveBeenCalled();
        expect(mockPut).not.toHaveBeenCalled();
        expect(mockDelete).not.toHaveBeenCalled();
    });

    it("only deletes removed clusters and puts new or modified clusters", async () => {
        mockGetAll.mockResolvedValueOnce([
            { id: "c1", faces: ["1_0", "2_0"] },
            { id: "c2", faces: ["3_0"] },
            { id: "c_removed", faces: ["4_0"] },
        ]);

        await saveFaceClusters([
            { id: "c1", faces: ["1_0", "2_0"] }, // unchanged
            { id: "c2", faces: ["3_0", "5_0"] }, // modified
            { id: "c_new", faces: ["6_0"] }, // added
        ]);

        expect(mockTransaction).toHaveBeenCalledTimes(1);
        expect(mockClear).not.toHaveBeenCalled();
        expect(mockDelete).toHaveBeenCalledTimes(1);
        expect(mockDelete).toHaveBeenCalledWith("c_removed");
        expect(mockPut).toHaveBeenCalledTimes(2);
        expect(mockPut).toHaveBeenCalledWith({
            id: "c2",
            faces: ["3_0", "5_0"],
        });
        expect(mockPut).toHaveBeenCalledWith({ id: "c_new", faces: ["6_0"] });
    });
});
