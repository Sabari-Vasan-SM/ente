import { beforeEach, describe, expect, it, vi } from "vitest";

interface MockFFmpegInstance {
    load: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
    createDir: ReturnType<typeof vi.fn>;
    mount: ReturnType<typeof vi.fn>;
    unmount: ReturnType<typeof vi.fn>;
    deleteDir: ReturnType<typeof vi.fn>;
    deleteFile: ReturnType<typeof vi.fn>;
    execSpy: ReturnType<typeof vi.fn>;
    ffprobeSpy: ReturnType<typeof vi.fn>;
    exec: (...args: unknown[]) => Promise<number>;
    ffprobe: (...args: unknown[]) => Promise<number>;
    readFile: ReturnType<typeof vi.fn>;
}

const instances: MockFFmpegInstance[] = [];
let nextBehavior: ((instance: MockFFmpegInstance) => void)[] = [];

vi.mock("@ffmpeg/ffmpeg", () => {
    class FFmpeg {
        load = vi.fn().mockResolvedValue(true);
        terminate = vi.fn();
        createDir = vi.fn().mockResolvedValue(true);
        mount = vi.fn().mockResolvedValue(true);
        unmount = vi.fn().mockResolvedValue(true);
        deleteDir = vi.fn().mockResolvedValue(true);
        deleteFile = vi.fn().mockResolvedValue(true);
        execSpy = vi.fn().mockResolvedValue(0);
        ffprobeSpy = vi.fn().mockResolvedValue(0);
        exec = (...args: unknown[]) => this.execSpy(...args) as Promise<number>;
        ffprobe = (...args: unknown[]) =>
            this.ffprobeSpy(...args) as Promise<number>;
        readFile = vi.fn();

        constructor() {
            const configure = nextBehavior.shift();
            if (configure) configure(this);
            instances.push(this);
        }
    }

    return { FFmpeg, FFFSType: { WORKERFS: "WORKERFS" } };
});

import {
    determineVideoDurationWeb,
    ffmpegExecWeb,
} from "ente-gallery/services/ffmpeg/web";

describe("ffmpeg web WASM recovery", () => {
    beforeEach(() => {
        nextBehavior = [];
    });

    it("skips cleanup and retries once with a fresh FFmpeg instance when isHDRVideo crashes", async () => {
        nextBehavior = [
            (first) => {
                first.ffprobeSpy.mockRejectedValue(
                    new WebAssembly.RuntimeError("index out of bounds"),
                );
            },
            (second) => {
                second.readFile.mockImplementation(
                    (_path: string, encoding?: string) =>
                        encoding === "utf8"
                            ? Promise.resolve(JSON.stringify({ streams: [{}] }))
                            : Promise.resolve(new Uint8Array([1, 2, 3])),
                );
            },
        ];

        const result = await ffmpegExecWeb(
            {
                default: ["-i", "INPUT", "OUTPUT"],
                hdr: ["-i", "INPUT", "-hdr", "OUTPUT"],
            },
            new Blob(["video"]),
            "mp4",
        );

        expect(result).toEqual(new Uint8Array([1, 2, 3]));
        expect(instances).toHaveLength(2);

        const [first, second] = instances;
        expect(first!.terminate).toHaveBeenCalledTimes(1);
        expect(first!.execSpy).not.toHaveBeenCalled();
        expect(first!.deleteFile).not.toHaveBeenCalled();
        expect(first!.unmount).not.toHaveBeenCalled();
        expect(first!.deleteDir).not.toHaveBeenCalled();

        expect(second!.execSpy).toHaveBeenCalledTimes(1);
        expect(second!.deleteFile).toHaveBeenCalled();
        expect(second!.unmount).toHaveBeenCalledTimes(1);
        expect(second!.deleteDir).toHaveBeenCalledTimes(1);
    });

    it("retries determineVideoDurationWeb once on WASM crash", async () => {
        // Reuse the active instance from the previous test and crash its ffprobe.
        const active = instances[instances.length - 1]!;
        active.ffprobeSpy.mockRejectedValueOnce(
            new WebAssembly.RuntimeError("index out of bounds"),
        );

        nextBehavior = [
            (fresh) => {
                fresh.readFile.mockResolvedValue(
                    JSON.stringify({ format: { duration: "12.5" } }),
                );
            },
        ];

        const countBefore = instances.length;
        const duration = await determineVideoDurationWeb(new Blob(["video"]));

        expect(duration).toBe(12.5);
        expect(instances).toHaveLength(countBefore + 1);
        expect(active.terminate).toHaveBeenCalledTimes(1);
    });

    it("does not retry on non-WASM command failure", async () => {
        const active = instances[instances.length - 1]!;
        active.ffprobeSpy.mockResolvedValueOnce(1);

        const countBefore = instances.length;
        await expect(
            determineVideoDurationWeb(new Blob(["video"])),
        ).rejects.toThrow("ffprobe command failed with exit code 1");
        expect(instances).toHaveLength(countBefore);
        expect(active.terminate).not.toHaveBeenCalled();
    });
});
