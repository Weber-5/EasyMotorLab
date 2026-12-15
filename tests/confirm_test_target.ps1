# Resolve only the owned DirectUI confirmation for a disposable locked test file.
# The Windows 11 picker can expose virtual text and buttons with Win32 IDs of zero.
param(
    [Parameter(Mandatory)][long] $WindowHandle,
    [Parameter(Mandatory)][int] $OwnerId,
    [Parameter(Mandatory)][ValidateSet('locked.csv', 'locked.emlab')][string] $Leaf
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$dialog = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr] $WindowHandle)
if ($dialog.Current.ProcessId -ne $OwnerId) { throw 'Unrelated confirmation' }
$children = $dialog.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
)
$controls = @{}
foreach ($child in $children) {
    $entry = $child.Current
    if ($entry.ProcessId -ne $OwnerId) { continue }
    if ($entry.AutomationId -in 'ContentText','CommandButton_6','CommandButton_7') {
        if ($controls.ContainsKey($entry.AutomationId)) { throw 'Ambiguous picker prompt' }
        $controls[$entry.AutomationId] = $entry
    }
}
if (!$controls['ContentText'].Name.Contains($Leaf) -or !$controls['CommandButton_7'].IsEnabled) {
    throw 'The picker did not confirm the intended disposable file'
}
$yes = $controls['CommandButton_6']
if (!$yes.IsEnabled -or !$yes.NativeWindowHandle) { throw 'No affirmative action available' }
Write-Output $yes.NativeWindowHandle
