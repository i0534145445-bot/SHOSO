// Ghidra headless postScript: label the vector table, then decompile every
// function to C shards + an index.  Usage: -postScript FwDecompile.java out
// Replaces the old Jython scripts (Ghidra 12 runs Python only via PyGhidra).
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.decompiler.DecompileOptions;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.FunctionIterator;
import ghidra.program.model.symbol.SourceType;

import java.io.BufferedWriter;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;

public class FwDecompile extends GhidraScript {

	@Override
	public void run() throws Exception {
		File outDir = new File(args.length > 0 ? args[0] : "out");
		if (!outDir.isDirectory() && !outDir.mkdirs()) {
			printerr("fw_decompile: cannot create " + outDir.getAbsolutePath());
			return;
		}

		labelVectorTable();

		DecompInterface decomp = new DecompInterface();
		DecompileOptions opts = new DecompileOptions();
		decomp.setOptions(opts);
		decomp.toggleCCode(true);
		decomp.toggleSyntaxTree(false);
		decomp.setSimplificationStyle("decompile");
		if (!decomp.openProgram(currentProgram)) {
			printerr("fw_decompile: failed to open decompiler");
			return;
		}

		BufferedWriter index = new BufferedWriter(new OutputStreamWriter(
				new FileOutputStream(new File(outDir, "index.tsv")), StandardCharsets.UTF_8));
		BufferedWriter shard = null;
		int shardIdx = 0;
		int inShard = 0;
		final int perShard = 400;
		int total = 0;
		int failed = 0;

		FunctionIterator funcs = currentProgram.getFunctionManager().getFunctions(true);
		while (funcs.hasNext()) {
			Function f = funcs.next();
			if (shard == null || inShard >= perShard) {
				if (shard != null) {
					shard.close();
				}
				shard = new BufferedWriter(new OutputStreamWriter(
						new FileOutputStream(new File(outDir, String.format("functions_%05d.c", shardIdx))),
						StandardCharsets.UTF_8));
				shardIdx++;
				inShard = 0;
			}
			String ccode;
			try {
				DecompileResults res = decomp.decompileFunction(f, 5, monitor);
				if (res != null && res.decompileCompleted() && res.getDecompiledFunction() != null) {
					ccode = res.getDecompiledFunction().getC();
				}
				else {
					ccode = "/* decompile failed */\n";
					failed++;
				}
			}
			catch (Exception e) {
				ccode = "/* exception: " + e.getMessage() + " */\n";
				failed++;
			}
			shard.write("/* " + f.getEntryPoint().toString() + " " + f.getName() +
					" size=" + f.getNumBytes() + " */\n");
			shard.write(ccode);
			shard.write("\n");
			index.write(String.format("0x%x\t%s\t%d%n", f.getEntryPoint().getOffset(),
					f.getName(), f.getNumBytes()));
			total++;
			inShard++;
			if (total % 400 == 0) {
				println("fw_decompile: " + total + " done, failed=" + failed);
			}
			if (monitor.isCancelled()) {
				break;
			}
		}
		if (shard != null) {
			shard.close();
		}
		index.close();
		decomp.dispose();
		println("fw_decompile: DONE total=" + total + " failed=" + failed);
	}

	private void labelVectorTable() {
		try {
			Address base = currentProgram.getImageBase();
			byte[] vb = new byte[400]; // 100 vectors * 4
			int got = currentProgram.getMemory().getBytes(base, vb);
			int vectors = Math.min(got / 4, 100);
			for (int idx = 0; idx < vectors; idx++) {
				int v = (vb[idx * 4] & 0xff) | ((vb[idx * 4 + 1] & 0xff) << 8) |
						((vb[idx * 4 + 2] & 0xff) << 16) | ((vb[idx * 4 + 3] & 0xff) << 24);
				boolean thumb = (v & 1) == 1;
				int top = (v >>> 24) & 0xff;
				boolean plausible = thumb && (top == 0x10 || top == 0x11);
				if (idx > 16 && !plausible) {
					break; // past the core vectors, stop at the first junk entry
				}
				if (!plausible) {
					continue;
				}
				long handler = (v & ~1L) & 0xffffffffL;
				Address haddr = currentProgram.getAddressFactory().getDefaultAddressSpace().getAddress(handler);
				String name = (idx == 1) ? "reset" : String.format("vector_%02d", idx);
				try {
					currentProgram.getSymbolTable().createLabel(haddr, name, SourceType.ANALYSIS, false);
				}
				catch (Exception ignore) {
					// duplicate or non-code address — label is cosmetic
				}
				if (idx == 1 && getFunctionAt(haddr) == null) {
					try {
						createFunction(haddr, name);
					}
					catch (Exception ignore) {
						// analysis may already own this address
					}
				}
			}
			println("fw_setup: vector table scanned, " + vectors + " entries");
		}
		catch (Exception e) {
			printerr("fw_setup: vector labeling failed: " + e.getMessage());
		}
	}
}
