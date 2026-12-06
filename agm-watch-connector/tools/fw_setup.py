# Ghidra pre-script: label the Cortex-M vector table and set the reset entry.
# Part of the AGM Legion Pro firmware decompilation pipeline (agent 02).
# Runs headless before analysis; Jython (Ghidra) compatible.
from ghidra.program.model.symbol import SourceType
from jarray import zeros

BASE = 0x10020000          # XIP base of the HCPU user image
NAMES = {
    1: "reset_handler", 2: "nmi_handler", 3: "hardfault_handler",
    4: "memmanage_handler", 5: "busfault_handler", 6: "usagefault_handler",
    11: "svc_handler", 12: "debugmon_handler", 14: "pendsv_handler",
    15: "systick_handler",
}

prog = currentProgram
mem = prog.getMemory()
st = prog.getSymbolTable()


def u32(addr):
    b = zeros(4, "b")
    mem.getBytes(toAddr(addr), b)
    v = [(x & 0xFF) for x in b]
    return v[0] | (v[1] << 8) | (v[2] << 16) | (v[3] << 24)


def is_handler(val):
    # handlers live in XIP flash (0x10xxxxxx) with the Thumb bit set
    return (val & 1) == 1 and 0x10 <= (val >> 24) <= 0x11 and val > BASE


print("fw_setup: vector table @ 0x%x" % BASE)
try:
    st.createLabel(toAddr(BASE), "initial_sp", SourceType.USER_DEFINED)
except Exception:
    pass

for i in range(1, 100):
    try:
        val = u32(BASE + i * 4)
    except Exception as ex:
        print("fw_setup: read fail idx %d: %s" % (i, ex))
        break
    if not is_handler(val):
        if i > 16:
            break
        continue
    name = NAMES.get(i, "vector_%d" % i)
    addr = toAddr(val)          # odd address => Thumb entry in Ghidra ARM
    try:
        st.createLabel(addr, name, True, SourceType.USER_DEFINED)
    except Exception as ex:
        print("fw_setup: label %s fail: %s" % (name, ex))
    try:
        createFunction(addr, name)
    except Exception as ex:
        print("fw_setup: createFunction %s fail: %s" % (name, ex))
    if i == 1:
        try:
            setEntryPoint(addr)
        except Exception as ex:
            print("fw_setup: setEntryPoint fail: %s" % ex)
        print("fw_setup: reset handler @ 0x%x" % val)

print("fw_setup: done")
