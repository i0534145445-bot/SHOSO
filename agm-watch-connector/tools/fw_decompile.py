# Ghidra post-script: decompile every function to C shards + an index.
# Part of the AGM Legion Pro firmware decompilation pipeline (agent 02).
# Usage: -postScript fw_decompile.py <outdir>
# Jython (Ghidra) compatible.
import os

args = getScriptArgs()
outdir = args[0] if len(args) > 0 else "decompiled"
if not os.path.isdir(outdir):
    os.makedirs(outdir)

from ghidra.app.decompiler import DecompInterface
from ghidra.util.task import ConsoleTaskMonitor

prog = currentProgram
fm = prog.getFunctionManager()

decp = DecompInterface()
decp.openProgram(prog)
monitor = ConsoleTaskMonitor()

idx = open(os.path.join(outdir, "index.tsv"), "w")
idx.write("address\tname\tsize\n")

part = 0
fh = open(os.path.join(outdir, "functions_00000.c"), "w")
count = 0
failed = 0

for fn in fm.getFunctions(True):
    if monitor.isCancelled():
        break
    ep = fn.getEntryPoint()
    name = fn.getName()
    size = fn.getBody().getNumAddresses()
    idx.write("%s\t%s\t%d\n" % (ep, name, size))
    try:
        res = decp.decompileFunction(fn, 10, monitor)
        if res.decompileCompleted() and res.getDecompiledFunction() is not None:
            fh.write("\n/* ===== %s : %s ===== */\n%s\n"
                     % (ep, name, res.getDecompiledFunction().getC()))
        else:
            fh.write("\n/* ===== %s : %s : DECOMPILE FAILED ===== */\n" % (ep, name))
            failed += 1
    except Exception as ex:
        fh.write("\n/* ===== %s : %s : ERROR %s ===== */\n" % (ep, name, ex))
        failed += 1
    count += 1
    if count % 400 == 0:
        idx.flush()
        fh.flush()
        fh.close()
        part += 1
        fh = open(os.path.join(outdir, "functions_%05d.c" % part), "w")
        if count % 4000 == 0:
            print("fw_decompile: progress %d functions" % count)

fh.close()
idx.close()
print("fw_decompile: DONE total=%d failed=%d parts=%d"
      % (count, failed, part + 1))
