import glob,sys
from androguard.core.dex import DEX
from loguru import logger
logger.remove()
cn,mn=sys.argv[1],sys.argv[2]
for f in sorted(glob.glob('base/classes*.dex')):
    d=DEX(open(f,'rb').read())
    for c in d.get_classes():
        if c.get_name()!=cn: continue
        for m in c.get_methods():
            if m.get_name()==mn:
                for ins in m.get_instructions():
                    print(ins.get_name(),ins.get_output())
