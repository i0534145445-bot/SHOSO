import glob,sys
from androguard.core.dex import DEX
from androguard.core.analysis.analysis import Analysis
from loguru import logger
logger.remove()
targets=sys.argv[1:]
dx=Analysis()
for f in sorted(glob.glob('base/classes*.dex')):
    dx.add(DEX(open(f,'rb').read()))
dx.create_xref()
for t in targets:
    for m in dx.find_methods(classname='Lcom/zhapp/ble/ControlBleTools;',methodname=t):
        for (c,mm,off) in m.get_xref_from():
            print(t,'<-',c.name,mm.name)
